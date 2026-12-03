/*
 * BeatSync - beat_detector.jsx
 * --------------------------------------------------------------------------
 * Finds beats in an amplitude envelope (the "Both Channels" values read by
 * audio_reader.jsx). Pure computation: no After Effects objects are touched,
 * so the whole module is unit-tested in Node (tests/beat_detector_tests.js).
 *
 * Why peaks, and why not every keyframe: Convert Audio to Keyframes writes
 * one loudness value per frame, so every keyframe is just a sample. A beat
 * is a short, sudden rise in loudness that stands out from what came just
 * before it. The algorithm therefore keeps only local maxima that pass
 * three independent tests:
 *
 *   1. Threshold (0-100 %): the peak must reach this fraction of the track's
 *      loudness range. Removes quiet passages and background texture.
 *   2. Sensitivity (0-100): the peak must RISE above the quietest point in
 *      the preceding window by a required amount R. Higher sensitivity means
 *      a smaller rise is enough (more, softer beats). The rise must reach R
 *      twice: as a fraction of the track's loudness range AND as a fraction
 *      of the peak's own loudness (contrast). The range test alone is not
 *      enough: normalising a track with little dynamic range (or pure noise)
 *      stretches tiny wobbles to the full range, and they would all pass.
 *   3. Minimum spacing (ms): two beats can never be closer than this. When
 *      peaks compete, the louder one is kept (not simply the earlier one).
 *
 * "Loudness range" in tests 1 and 2 is, by default (adaptive mode), the
 * range of the music within ADAPT_WINDOW seconds of the peak, so a quiet
 * verse is judged on its own terms next to a loud chorus. With adaptive
 * off it is the whole track's range. See ADAPT_WINDOW below.
 *
 * Optional smoothing (a centred moving average) suppresses frame-to-frame
 * jitter before peaks are searched. Smoothing can shift and flatten a peak,
 * so each beat's time is then refined to the loudest RAW sample within the
 * smoothing radius. Beat times are always keyframe times, i.e. composition
 * times taken unchanged from the amplitude data.
 */
(function (g) {
    var BeatSync = g.BeatSync = g.BeatSync || {};
    var utils = BeatSync.utils;

    var detector = BeatSync.beatDetector = {};

    /** Defaults and limits shared with the UI (ui.jsx builds its controls from these). */
    detector.PARAMS = {
        sensitivity: { min: 0, max: 100, def: 50 },
        threshold: { min: 0, max: 100, def: 30 },
        minSpacing: { min: 50, max: 2000, def: 250 },   // milliseconds
        smoothing: { min: 0, max: 10, def: 1 },          // radius in frames
        adaptive: { min: 0, max: 1, def: 1 }             // 1 = measure against nearby loudness
    };

    /*
     * Adaptive mode: Threshold and Sensitivity are measured against the
     * loudness range of the surrounding ADAPT_WINDOW seconds (each side)
     * instead of the whole track, so a quiet verse keeps its beats next to a
     * loud chorus. The local range is never taken as smaller than
     * ADAPT_MIN_SHARE of the whole track's range; otherwise near-silence
     * would be stretched to full scale and its noise would become beats.
     */
    detector.ADAPT_WINDOW = 1.5;
    detector.ADAPT_MIN_SHARE = 0.15;

    /*
     * Required rise (in normalised loudness, 0-1) at sensitivity 0 and 100.
     * Linear in between: sensitivity 50 requires a rise of 26 % of the range.
     * Tuned on synthetic data (tests/sample_amplitude_data.json) where kicks
     * rise ~60 % and off-beat hi-hats ~10 %: the default keeps the kicks only,
     * high sensitivity also catches the hi-hats. Must be re-checked on real
     * music (docs/TESTING.md).
     */
    var RISE_AT_SENSITIVITY_0 = 0.5;
    var RISE_AT_SENSITIVITY_100 = 0.02;

    /** Below this normalised range the signal is considered flat. */
    var FLAT_EPSILON = 1e-9;

    /** Minimum number of beats before a tempo estimate is reported. */
    var MIN_BEATS_FOR_TEMPO = 4;

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    /**
     * Sliding minimum and range of `s` over [i - w, i + w], with the range
     * floored at minSpan. O(n) with monotonic queues (long songs at 30 fps
     * have thousands of samples, and ExtendScript is slow).
     * Returns { lo: [], span: [] }.
     */
    detector.localRange = function (s, w, minSpan) {
        var n = s.length;
        var lo = [];
        var span = [];
        var minQ = [];  // indices, values increasing
        var maxQ = [];  // indices, values decreasing
        var minHead = 0;
        var maxHead = 0;
        var added = 0;
        for (var i = 0; i < n; i++) {
            var right = Math.min(n - 1, i + w);
            while (added <= right) {
                while (minQ.length > minHead && s[minQ[minQ.length - 1]] >= s[added]) { minQ.pop(); }
                minQ.push(added);
                while (maxQ.length > maxHead && s[maxQ[maxQ.length - 1]] <= s[added]) { maxQ.pop(); }
                maxQ.push(added);
                added++;
            }
            var left = i - w;
            while (minQ[minHead] < left) { minHead++; }
            while (maxQ[maxHead] < left) { maxHead++; }
            var mn = s[minQ[minHead]];
            lo.push(mn);
            span.push(Math.max(s[maxQ[maxHead]] - mn, minSpan));
        }
        return { lo: lo, span: span };
    };

    /** Returns a complete, clamped, integer copy of the detection options. */
    detector.normalizeOptions = function (options) {
        var o = options || {};
        var out = {};
        for (var key in detector.PARAMS) {
            if (detector.PARAMS.hasOwnProperty(key)) {
                var p = detector.PARAMS[key];
                var v = o[key];
                if (typeof v === "string") { v = utils.parseNumber(v); }
                if (!utils.isFiniteNumber(v)) { v = p.def; }
                out[key] = Math.round(utils.clamp(v, p.min, p.max));
            }
        }
        return out;
    };

    /** Required rise for a sensitivity value (0-100). */
    detector.requiredRise = function (sensitivity) {
        var s = utils.clamp(sensitivity, 0, 100) / 100;
        return RISE_AT_SENSITIVITY_0 + (RISE_AT_SENSITIVITY_100 - RISE_AT_SENSITIVITY_0) * s;
    };

    /**
     * Centred moving average with the given radius (window = 2 * radius + 1),
     * truncated at both ends. Runs in O(n) with a running sum. Radius 0
     * returns a copy of the input.
     */
    detector.smooth = function (values, radius) {
        var n = values.length;
        var out = [];
        var r = Math.max(0, Math.round(radius || 0));
        if (r === 0) {
            for (var c = 0; c < n; c++) { out.push(values[c]); }
            return out;
        }
        var sum = 0;
        var lo = 0;
        var hi = -1;
        for (var i = 0; i < n; i++) {
            var wantLo = Math.max(0, i - r);
            var wantHi = Math.min(n - 1, i + r);
            while (hi < wantHi) { hi++; sum += values[hi]; }
            while (lo < wantLo) { sum -= values[lo]; lo++; }
            out.push(sum / (hi - lo + 1));
        }
        return out;
    };

    function median(numbers) {
        var sorted = numbers.slice(0);
        sorted.sort(function (a, b) { return a - b; });
        var n = sorted.length;
        if (n === 0) { return NaN; }
        var mid = Math.floor(n / 2);
        return (n % 2) ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }

    /** Index of the largest raw value in [from, to] (first one on ties). */
    function argMax(values, from, to) {
        var best = from;
        for (var i = from + 1; i <= to; i++) {
            if (values[i] > values[best]) { best = i; }
        }
        return best;
    }

    function fail(message) {
        return { ok: false, error: message };
    }

    /* ------------------------------------------------------------------ */
    /* Detection                                                           */
    /* ------------------------------------------------------------------ */

    /**
     * Detects beats.
     *
     * @param times   strictly increasing composition times in seconds
     * @param values  amplitude values, same length as times
     * @param options { sensitivity, threshold, minSpacing (ms), smoothing (frames) }
     *
     * Returns
     *   { ok: true, beats: [{ time, keyIndex, strength, rise, contrast, value }], count,
     *     options, candidates, rejectedByThreshold, rejectedBySensitivity,
     *     rejectedBySpacing, tempo: { medianInterval, bpm } | null, flat }
     * or { ok: false, error }.
     *
     * strength is the beat's loudness in the analysed (smoothed) signal,
     * normalised to 0-1 over the whole track; later stages scale marker
     * labels and animation intensity with it.
     */
    detector.detect = function (times, values, options) {
        if (!times || !values || times.length !== values.length) {
            return fail("Beat detection needs matching lists of times and values.");
        }
        var n = values.length;
        if (n < 3) {
            return fail("Beat detection needs at least 3 amplitude values (got " + n + ").");
        }
        for (var k = 0; k < n; k++) {
            if (!utils.isFiniteNumber(values[k]) || !utils.isFiniteNumber(times[k])) {
                return fail("Amplitude value " + (k + 1) + " is not a valid number.");
            }
            if (k > 0 && times[k] <= times[k - 1]) {
                return fail("Amplitude times must increase (problem at value " + (k + 1) + ").");
            }
        }

        var opts = detector.normalizeOptions(options);
        var spacing = opts.minSpacing / 1000;
        var radius = opts.smoothing;
        var floor = opts.threshold / 100;
        var needRise = detector.requiredRise(opts.sensitivity);

        var result = {
            ok: true,
            beats: [],
            count: 0,
            options: opts,
            candidates: 0,
            rejectedByThreshold: 0,
            rejectedBySensitivity: 0,
            rejectedBySpacing: 0,
            tempo: null,
            flat: false
        };

        // 1. Smooth, then normalise the analysed signal to 0-1.
        var s = detector.smooth(values, radius);
        var sMin = Infinity;
        var sMax = -Infinity;
        var i;
        for (i = 0; i < n; i++) {
            if (s[i] < sMin) { sMin = s[i]; }
            if (s[i] > sMax) { sMax = s[i]; }
        }
        if (sMax - sMin < FLAT_EPSILON) {
            result.flat = true;
            return result;
        }
        var range = sMax - sMin;
        var norm = [];
        for (i = 0; i < n; i++) { norm.push((s[i] - sMin) / range); }

        // Look-back window for the "rise" test: the valley before a beat lies
        // within one minimum spacing of it (beats cannot be closer than that).
        // At least 2 samples so a single noisy sample is not the whole valley.
        var interval = (times[n - 1] - times[0]) / (n - 1);

        // Scale for the threshold and rise tests: per sample in adaptive
        // mode, the whole track otherwise. `strength` (used for animation
        // and marker comments) always stays relative to the whole track.
        var local = opts.adaptive === 1 ?
            detector.localRange(s, Math.max(1, Math.round(detector.ADAPT_WINDOW / interval)),
                detector.ADAPT_MIN_SHARE * range) : null;
        var lookback = Math.max(2, Math.round(Math.max(spacing, 0.1) / interval));

        // 2. Local maxima. A plateau counts once, at its first sample, and
        //    only if the signal falls after it. The first and last samples
        //    can never be confirmed as peaks.
        var accepted = [];
        for (i = 1; i < n - 1; i++) {
            if (!(norm[i] > norm[i - 1])) { continue; }
            var j = i;
            while (j + 1 < n && norm[j + 1] === norm[i]) { j++; }
            if (j + 1 >= n) { break; }
            if (norm[j + 1] < norm[i]) {
                result.candidates++;

                // 3. Threshold test.
                var level = local ? (s[i] - local.lo[i]) / local.span[i] : norm[i];
                if (level < floor) {
                    result.rejectedByThreshold++;
                } else {
                    // 4. Sensitivity (rise) test.
                    var valley = s[i];
                    for (var b = Math.max(0, i - lookback); b < i; b++) {
                        if (s[b] < valley) { valley = s[b]; }
                    }
                    var rise = (s[i] - valley) / (local ? local.span[i] : range);
                    // Contrast: the same rise relative to the peak's own
                    // loudness, in the un-normalised (smoothed) signal.
                    var peakLevel = Math.abs(s[i]);
                    var contrast = peakLevel > FLAT_EPSILON ? (s[i] - valley) / peakLevel : 0;
                    if (rise < needRise || contrast < needRise) {
                        result.rejectedBySensitivity++;
                    } else {
                        var at = argMax(values, Math.max(0, i - radius), Math.min(n - 1, j + radius));
                        accepted.push({
                            time: times[at],
                            keyIndex: at,
                            strength: norm[i],
                            rise: rise,
                            contrast: contrast,
                            value: values[at]
                        });
                    }
                }
            }
            i = j;
        }

        // 5. Minimum spacing, strongest first. Accepted beats are bucketed by
        //    time (bucket = spacing) so each check only looks at neighbouring
        //    buckets: O(candidates) instead of O(candidates x beats), which
        //    matters in ExtendScript on long songs at high sensitivity.
        accepted.sort(function (a, c) {
            if (c.strength !== a.strength) { return c.strength - a.strength; }
            if (c.rise !== a.rise) { return c.rise - a.rise; }
            return a.time - c.time;
        });
        var buckets = {};
        var kept = [];
        for (i = 0; i < accepted.length; i++) {
            var beat = accepted[i];
            var bucket = Math.floor(beat.time / spacing);
            var clash = false;
            for (var d = -1; d <= 1 && !clash; d++) {
                var list = buckets[bucket + d];
                if (!list) { continue; }
                for (var m = 0; m < list.length; m++) {
                    // Tolerance absorbs floating-point error at exact spacing.
                    if (Math.abs(list[m].time - beat.time) < spacing - 1e-9) { clash = true; break; }
                }
            }
            if (clash) {
                result.rejectedBySpacing++;
                continue;
            }
            if (!buckets[bucket]) { buckets[bucket] = []; }
            buckets[bucket].push(beat);
            kept.push(beat);
        }
        kept.sort(function (a, c) { return a.time - c.time; });

        result.beats = kept;
        result.count = kept.length;

        // 6. Tempo estimate from the median gap between beats. Only a hint:
        //    music with syncopation or half-time feel can read as 2x or 0.5x.
        if (kept.length >= MIN_BEATS_FOR_TEMPO) {
            var gaps = [];
            for (i = 1; i < kept.length; i++) { gaps.push(kept[i].time - kept[i - 1].time); }
            var med = median(gaps);
            if (med > 0) {
                result.tempo = { medianInterval: med, bpm: 60 / med };
            }
        }
        return result;
    };

    /** One-line human summary of a detection result. */
    detector.summarize = function (res, comp) {
        if (!res || !res.ok) { return ""; }
        if (res.count === 0) { return "No beats detected."; }
        var s = res.count + " beat" + (res.count === 1 ? "" : "s") +
            " | first " + utils.formatCompTime(res.beats[0].time, comp) +
            " | last " + utils.formatCompTime(res.beats[res.count - 1].time, comp);
        if (res.tempo) { s += " | ~" + Math.round(res.tempo.bpm) + " BPM"; }
        return s;
    };
})((typeof $ !== "undefined" && $.global) ? $.global : this);
