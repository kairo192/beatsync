/*
 * Minimal mock of the After Effects scripting DOM used by BeatSync.
 *
 * IMPORTANT: this mock reproduces the documented API surface BeatSync calls
 * (1-based collections, keyTime/keyValue, matchNames, "Object is invalid"
 * errors on deleted objects). It cannot prove how the real application
 * behaves - see docs/TESTING.md for the checks that must be run inside
 * After Effects.
 */
"use strict";

let nextId = 1;

/** Wraps an object so any property access throws once it is invalidated. */
function invalidatable(target) {
    return new Proxy(target, {
        get(obj, key, receiver) {
            if (obj.__invalid && key !== "__invalid" && key !== "__target") {
                throw new Error("Object is invalid");
            }
            if (key === "__target") { return obj; }
            return Reflect.get(obj, key, receiver);
        }
    });
}

/** PropertyValueType / KeyframeInterpolationType enums (values are arbitrary in the mock). */
const PVT = { NO_VALUE: 6012, ThreeD_SPATIAL: 6013, ThreeD: 6014, TwoD_SPATIAL: 6015, TwoD: 6016, OneD: 6017 };
const KIT = { LINEAR: 6612, BEZIER: 6613, HOLD: 6614 };

class KeyframeEase {
    constructor(speed, influence) {
        if (influence < 0.1 || influence > 100) { throw new Error("After Effects error: influence out of range"); }
        this.speed = speed;
        this.influence = influence;
    }
}

class Property {
    constructor(opts) {
        this.name = opts.name || "Slider";
        this.matchName = opts.matchName || "ADBE Slider Control-0001";
        this.keys = (opts.keys || []).map((k) => ({ time: k.time, value: k.value }));
        this.value = opts.value !== undefined ? opts.value : 0;
        this.expression = opts.expression || "";
        this.expressionEnabled = !!opts.expressionEnabled;
        this.keyTimeCalls = 0;
        this.dimensionsSeparated = !!opts.dimensionsSeparated;
        this.canVaryOverTime = opts.canVaryOverTime !== false;
        this.spatialTangents = {}; // key time -> {in, out}
        this.propertyValueType = opts.propertyValueType || PVT.OneD;
        // Ease array length AE accepts; defaults follow the documented rule.
        this.easeDims = opts.easeDims || (this.propertyValueType === PVT.TwoD ? 2 :
            this.propertyValueType === PVT.ThreeD ? 3 : 1);
        this.interpolation = {}; // key time -> {in, out}
        this.temporalEase = {};  // key time -> {in: [KeyframeEase], out: [...]}
    }
    setInterpolationTypeAtKey(i, inType, outType) {
        this.checkIndex(i);
        this.interpolation[this.keys[i - 1].time] = { in: inType, out: outType === undefined ? inType : outType };
    }
    setTemporalEaseAtKey(i, inEase, outEase) {
        this.checkIndex(i);
        if (this.failEase) { throw new Error("After Effects error: ease failed (mock)"); }
        if (inEase.length !== this.easeDims || (outEase && outEase.length !== this.easeDims)) {
            throw new Error("After Effects error: ease array length " + inEase.length + ", expected " + this.easeDims);
        }
        this.easeCalls = (this.easeCalls || 0) + 1;
        this.temporalEase[this.keys[i - 1].time] = { in: inEase.slice(), out: (outEase || inEase).slice() };
    }
    setSpatialTangentsAtKey(i, inT, outT) {
        this.checkIndex(i);
        if (this.failTangents) { throw new Error("After Effects error: tangents failed (mock)"); }
        this.spatialTangents[this.keys[i - 1].time] = { in: inT.slice(), out: outT.slice() };
    }
    get numKeys() { return this.keys.length; }
    checkIndex(i) {
        if (i < 1 || i > this.keys.length || Math.floor(i) !== i) {
            throw new Error("After Effects error: keyIndex " + i + " out of range");
        }
    }
    keyTime(i) { this.checkIndex(i); this.keyTimeCalls++; return this.keys[i - 1].time; }
    keyValue(i) { this.checkIndex(i); return this.keys[i - 1].value; }

    /**
     * Adds a key, or replaces the value of a key at the same time (as AE
     * does). Marker values are copied like AE copies them; stripParameters
     * simulates an AE version that drops marker parameters.
     */
    setValueAtTime(t, v) {
        if (this.dimensionsSeparated) { throw new Error("After Effects error: dimensions are separated"); }
        if (this.failWrites) { throw new Error("After Effects error: write failed (mock)"); }
        if (typeof t !== "number" || !isFinite(t)) { throw new Error("After Effects error: invalid time"); }
        this.writeCalls = (this.writeCalls || 0) + 1;
        let value = v;
        if (v instanceof MarkerValue) {
            value = v.clone();
            if (this.stripParameters) { value._params = {}; }
        } else if (Array.isArray(v)) {
            value = v.slice();
        }
        const existing = this.keys.findIndex((k) => Math.abs(k.time - t) < 1e-9);
        if (existing >= 0) {
            this.keys[existing].value = value;
            return;
        }
        let at = this.keys.findIndex((k) => k.time > t);
        if (at < 0) { at = this.keys.length; }
        this.keys.splice(at, 0, { time: t, value: value });
    }
    setValuesAtTimes(times, values) {
        for (let i = 0; i < times.length; i++) { this.setValueAtTime(times[i], values[i]); }
    }
    removeKey(i) {
        this.checkIndex(i);
        if (this.failRemove) { throw new Error("After Effects error: remove failed (mock)"); }
        this.keys.splice(i - 1, 1);
    }
    nearestKeyIndex(t) {
        if (this.keys.length === 0) { throw new Error("After Effects error: no keys"); }
        let best = 0;
        for (let i = 1; i < this.keys.length; i++) {
            if (Math.abs(this.keys[i].time - t) < Math.abs(this.keys[best].time - t)) { best = i; }
        }
        return best + 1;
    }
    /** Linear interpolation (real AE also honours eases; enough for tests). */
    valueAtTime(t) {
        const k = this.keys;
        if (k.length === 0) { return Array.isArray(this.value) ? this.value.slice() : this.value; }
        const copy = (v) => (Array.isArray(v) ? v.slice() : v);
        if (t <= k[0].time) { return copy(k[0].value); }
        if (t >= k[k.length - 1].time) { return copy(k[k.length - 1].value); }
        for (let i = 0; i < k.length - 1; i++) {
            if (t >= k[i].time && t <= k[i + 1].time) {
                const f = (t - k[i].time) / (k[i + 1].time - k[i].time);
                const a = k[i].value, b = k[i + 1].value;
                if (Array.isArray(a)) { return a.map((x, j) => x + (b[j] - x) * f); }
                return a + (b - a) * f;
            }
        }
        return copy(k[k.length - 1].value);
    }
}

/** Mock of AE's MarkerValue (comment, duration, parameters). */
class MarkerValue {
    constructor(comment, chapter, url, frameTarget, cuePointName, params) {
        this.comment = comment === undefined ? "" : String(comment);
        this.chapter = chapter || "";
        this.url = url || "";
        this.frameTarget = frameTarget || "";
        this.cuePointName = cuePointName || "";
        this.duration = 0;
        this.label = 0;
        this._params = {};
        if (params) { this.setParameters(params); }
    }
    setParameters(obj) {
        this._params = {};
        for (const k of Object.keys(obj)) { this._params[k] = String(obj[k]); }
    }
    getParameters() { return Object.assign({}, this._params); }
    clone() {
        const m = new MarkerValue(this.comment, this.chapter, this.url, this.frameTarget, this.cuePointName);
        m.duration = this.duration;
        m.label = this.label;
        m._params = Object.assign({}, this._params);
        return m;
    }
}

/** Marker property for a comp. markers: [{time, comment, params}] */
function markerProperty(markers) {
    const prop = new Property({ name: "Marker", matchName: "ADBE Marker", value: null });
    (markers || []).forEach((m) => {
        prop.setValueAtTime(m.time, new MarkerValue(m.comment || "", "", "", "", "", m.params));
    });
    prop.writeCalls = 0;
    return prop;
}

class PropertyGroup {
    constructor(name, matchName, children) {
        this.name = name;
        this.matchName = matchName;
        this.children = children || [];
    }
    get numProperties() { return this.children.length; }
    property(ref) {
        if (typeof ref === "number") {
            return this.children[ref - 1] || null;
        }
        for (const c of this.children) {
            if (c.name === ref || c.matchName === ref) { return c; }
        }
        return null;
    }
}

/**
 * Transform group like AE's. o: {scale, opacity, position, separated,
 * keys: {scale: [...], opacity: [...], position: [...]}, expressions: {...}}
 */
function transformGroup(o) {
    const opts = o || {};
    const keys = opts.keys || {};
    const exprs = opts.expressions || {};
    const pos = opts.position || [960, 540, 0];
    const make = (name, matchName, value, extra) => new Property(Object.assign({
        name, matchName, value, keys: keys[name.toLowerCase()] || [],
        expression: exprs[name.toLowerCase()] || "", expressionEnabled: !!exprs[name.toLowerCase()]
    }, extra || {}));
    const children = [
        make("Anchor Point", "ADBE Anchor Point", [0, 0, 0]),
        make("Position", "ADBE Position", pos, { dimensionsSeparated: !!opts.separated, propertyValueType: PVT.ThreeD_SPATIAL }),
        make("X Position", "ADBE Position_0", pos[0]),
        make("Y Position", "ADBE Position_1", pos[1], { keys: keys.yposition || [] }),
        make("Scale", "ADBE Scale", opts.scale || [100, 100, 100],
            { propertyValueType: PVT.ThreeD, easeDims: opts.scaleEaseDims }),
        make("Rotation", "ADBE Rotate Z", 0),
        make("Opacity", "ADBE Opacity", opts.opacity !== undefined ? opts.opacity : 100)
    ];
    if (opts.noScale) { children.splice(4, 1); }
    return new PropertyGroup("Transform", "ADBE Transform Group", children);
}

function sliderEffect(name, keys, extra) {
    const prop = new Property(Object.assign({ name: "Slider", keys: keys }, extra || {}));
    return new PropertyGroup(name, "ADBE Slider Control", [prop]);
}

class Layer {
    constructor(opts) {
        this.name = opts.name || "Layer";
        this.hasAudio = !!opts.hasAudio;
        this.selected = !!opts.selected;
        this.id = opts.id !== undefined ? opts.id : nextId++;
        this.index = 0; // set by the comp
        this.noEffects = !!opts.noEffects; // cameras/lights have no Effects group
        this.effects = new PropertyGroup("Effects", "ADBE Effect Parade", opts.effects || []);
        this.locked = !!opts.locked;
        this.inPoint = opts.inPoint !== undefined ? opts.inPoint : 0;
        this.outPoint = opts.outPoint !== undefined ? opts.outPoint : 1000;
        if (opts.hasVideo !== undefined) { this.hasVideo = opts.hasVideo; }
        this.transform = opts.noTransform ? null : transformGroup(opts.transform);
    }
    property(ref) {
        if (ref === "ADBE Effect Parade" || ref === "Effects") {
            return this.noEffects ? null : this.effects;
        }
        if (ref === "ADBE Transform Group" || ref === "Transform") {
            return this.transform;
        }
        return null;
    }
    /** Test helper: a transform property by match name. */
    tp(matchName) { return this.transform.property(matchName); }
}

class CompItem {
    constructor(opts) {
        this.name = opts.name || "Comp 1";
        this.id = opts.id !== undefined ? opts.id : nextId++;
        this.width = opts.width || 1920;
        this.height = opts.height || 1080;
        this.frameRate = opts.frameRate || 30;
        this.frameDuration = 1 / this.frameRate;
        this.duration = opts.duration !== undefined ? opts.duration : 10;
        this.displayStartTime = opts.displayStartTime || 0;
        this._layers = [];
        // AE versions before 14.0 have no CompItem.markerProperty.
        if (!opts.noMarkerProperty) { this.markerProperty = markerProperty(opts.markers); }
    }
    get numLayers() { return this._layers.length; }
    layer(i) {
        const l = this._layers[i - 1];
        if (!l) { throw new Error("After Effects error: layer index " + i + " out of range"); }
        return l;
    }
    get selectedLayers() { return this._layers.filter((l) => l.selected); }
    /** Adds a layer (wrapped so it can be invalidated) at the top or bottom. */
    addLayer(layer, atTop) {
        const wrapped = invalidatable(layer);
        if (atTop) { this._layers.unshift(wrapped); } else { this._layers.push(wrapped); }
        this._reindex();
        return wrapped;
    }
    removeLayer(wrapped) {
        this._layers = this._layers.filter((l) => l !== wrapped);
        wrapped.__target.__invalid = true;
        this._reindex();
    }
    moveLayer(wrapped, newIndex) {
        this._layers = this._layers.filter((l) => l !== wrapped);
        this._layers.splice(newIndex - 1, 0, wrapped);
        this._reindex();
    }
    _reindex() {
        this._layers.forEach((l, i) => { l.__target.index = i + 1; });
    }
}

class FootageItem {
    constructor(name) { this.name = name; this.id = nextId++; }
}

function createSettings() {
    const store = {};
    return {
        store,
        haveSetting(section, key) { return Object.prototype.hasOwnProperty.call(store, section + "/" + key); },
        getSetting(section, key) { return store[section + "/" + key]; },
        saveSetting(section, key, value) {
            if (typeof value !== "string") { throw new Error("saveSetting expects a string"); }
            store[section + "/" + key] = value;
        }
    };
}

function createApp() {
    const items = [];
    const project = {
        activeItem: null,
        get numItems() { return items.length; },
        item(i) { return items[i - 1]; },
        addItem(it) { items.push(it); return it; }
    };
    const app = {
        version: "99.0x0 (mock)",
        project,
        settings: createSettings(),
        undoDepth: 0,
        undoGroups: [],
        // Menu commands: name -> id. Tests register behaviour in commandHandlers.
        menuCommands: { "Convert Audio to Keyframes": 5015 },
        commandHandlers: {},
        executedCommands: [],
        findMenuCommandId(name) { return this.menuCommands[name] || 0; },
        executeCommand(id) {
            this.executedCommands.push(id);
            const handler = this.commandHandlers[id];
            if (handler) { handler(this); }
        },
        beginUndoGroup(name) { this.undoDepth++; this.undoGroups.push(name); },
        endUndoGroup() { this.undoDepth--; }
    };
    return app;
}

/** Keyframe list from an array of values, one per frame starting at startTime. */
function framesToKeys(values, frameRate, startTime) {
    const start = startTime || 0;
    return values.map((v, i) => ({ time: start + i / frameRate, value: v }));
}

/**
 * Builds a layer shaped like the result of Convert Audio to Keyframes.
 * opts.names lets tests simulate localized effect names.
 */
function amplitudeLayer(keys, opts) {
    const o = opts || {};
    const names = o.names || ["Left Channel", "Right Channel", "Both Channels"];
    const left = keys.map((k) => ({ time: k.time, value: k.value * 0.9 }));
    const right = keys.map((k) => ({ time: k.time, value: k.value * 1.1 }));
    return new Layer({
        name: o.layerName || "Audio Amplitude",
        effects: [
            sliderEffect(names[0], left),
            sliderEffect(names[1], right),
            sliderEffect(names[2], keys, o.bothExtra)
        ]
    });
}

module.exports = {
    Property,
    PropertyGroup,
    MarkerValue,
    markerProperty,
    KeyframeEase,
    PropertyValueType: PVT,
    KeyframeInterpolationType: KIT,
    Layer,
    CompItem,
    FootageItem,
    createApp,
    sliderEffect,
    transformGroup,
    amplitudeLayer,
    framesToKeys,
    invalidatable
};
