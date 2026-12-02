/*
 * Minimal ScriptUI mock: enough to build the BeatSync panel, inspect its
 * controls and fire their event handlers from Node. It does not emulate
 * layout or rendering - visual checks must be done in After Effects.
 */
"use strict";

function makeGraphics() {
    return {
        font: { name: "dialog", style: "REGULAR", size: 12 },
        PenType: { SOLID_COLOR: 0 },
        BrushType: { SOLID_COLOR: 0 },
        foregroundColor: null,
        newPen(type, color, width) { return { type, color, width }; },
        newBrush(type, color) { return { type, color }; }
    };
}

class Element {
    constructor(type, text, props) {
        this.type = type;
        this.text = text === undefined ? "" : text;
        this.properties = props || {};
        this.children = [];
        this.enabled = true;
        this.visible = true;
        this.helpTip = "";
        this.preferredSize = { width: -1, height: -1 };
        this.graphics = makeGraphics();
        this.layout = { layout() {}, resize() {} };
        this.items = [];
        this._selection = null;
    }

    add(type, bounds, a, b, c) {
        if (this.type === "dropdownlist" && type === "item") {
            const item = { text: bounds, index: this.items.length };
            this.items.push(item);
            return item;
        }
        let el;
        if (type === "slider") {
            el = new Element(type, "");
            el.value = a; el.minvalue = b; el.maxvalue = c;
        } else if (type === "dropdownlist") {
            el = new Element(type, "");
            (a || []).forEach((t) => el.add("item", t));
        } else if (type === "checkbox") {
            el = new Element(type, a);
            el.value = false;
        } else {
            el = new Element(type, a, b);
        }
        el.parent = this;
        this.children.push(el);
        return el;
    }

    removeAll() { this.items = []; this._selection = null; }

    /* ScriptUI fires onChange when a dropdown selection is set from code. */
    get selection() { return this._selection; }
    set selection(v) {
        if (v === null || v === undefined) { this._selection = null; }
        else if (typeof v === "number") { this._selection = this.items[v] || null; }
        else { this._selection = v; }
        if (typeof this.onChange === "function") { this.onChange(); }
    }

    /** Depth-first search helper for tests. */
    findAll(pred, out) {
        out = out || [];
        if (pred(this)) { out.push(this); }
        this.children.forEach((ch) => ch.findAll(pred, out));
        return out;
    }
}

class Window extends Element {
    constructor(type, title, bounds, props) {
        super(type, title, props);
        this.shown = false;
        this.updates = 0;
    }
    center() {}
    show() { this.shown = true; }
    update() { this.updates++; }
}

class Panel extends Element {
    constructor() { super("panel", ""); }
}

const ScriptUI = {
    newFont(name, style, size) { return { name, style, size }; },
    FontStyle: { BOLD: "BOLD", REGULAR: "REGULAR" }
};

module.exports = { Element, Window, Panel, ScriptUI };
