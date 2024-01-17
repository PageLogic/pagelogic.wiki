"use strict";
(() => {
  // src/runtime/core/value.ts
  var Value = class _Value {
    static {
      this.uninitialized = Symbol("uninitialized");
    }
    constructor(scope, key, props, cb) {
      this.scope = scope;
      this.key = key;
      this.props = props;
      this.cycle = 0;
      this.v1 = _Value.uninitialized;
      this.v2 = void 0;
      this.cb = cb;
      if (key === DATA_KEY) {
        this.cb = (v) => this.scope.getReplicator().dataValueCB(v);
      }
    }
    link() {
      this.props.refs?.forEach((ref) => {
        let that = void 0;
        try {
          that = ref.apply(this.scope.proxy);
          if (that === this) {
            that = this.scope.parent ? ref.apply(this.scope.parent.proxy) : void 0;
          }
        } catch (ignored) {
        }
        if (that) {
          (this.src ?? (this.src = /* @__PURE__ */ new Set())).add(that);
          (that.dst ?? (that.dst = /* @__PURE__ */ new Set())).add(this);
        }
      });
    }
    unlink() {
      this.src?.forEach((o) => o?.dst?.delete(this));
      delete this.src;
    }
    get() {
      this.update();
      return this.v2;
    }
    set(val) {
      const old = this.v1;
      this.v1 = val;
      this.props.exp = function() {
        return val;
      };
      if (old == null ? val != null : old !== val) {
        this.cb ? this.v2 = this.cb(val) : this.v2 = val;
        this.propagate();
      }
    }
    update() {
      if (this.cycle < this.scope.ctx.cycle) {
        this.cycle = this.scope.ctx.cycle;
        const old = this.v1;
        try {
          this.v1 = this.props.exp.apply(this.scope.proxy);
        } catch (ignored) {
        }
        if (old == null ? this.v1 != null : old !== this.v1) {
          this.cb ? this.v2 = this.cb(this.v1) : this.v2 = this.v1;
          this.dst && this.scope.ctx.refreshLevel < 1 && this.propagate();
        }
      }
    }
    propagate() {
      if (this.scope.ctx.pushLevel < 1) {
        this.scope.ctx.cycle++;
      }
      this.scope.ctx.pushLevel++;
      try {
        this.dst?.forEach((v) => v.update());
      } catch (ignored) {
      }
      this.scope.ctx.pushLevel--;
    }
  };

  // src/runtime/core/scope.ts
  var Scope = class _Scope {
    constructor(ctx, parent, props, cloneIndex) {
      this.inited = false;
      this.ctx = ctx;
      this.parent = parent;
      this.props = props;
      this.id = props.id + (cloneIndex != null ? `.${cloneIndex}` : "");
      this.isClone = cloneIndex != null;
      this.children = [];
      this.object = /* @__PURE__ */ Object.create(null);
      this.proxy = new Proxy(this.object, this.initHandler());
      this.values = this.initValues();
      if (parent) {
        parent.children.push(this);
      }
      if (props.name && !this.isClone) {
        (parent ? parent : this).object[props.name] = this.proxy;
      }
      this.object[SCOPE_KEY] = this;
      this.object[NAME_KEY] = props.name;
      this.object[OUTER_KEY] = () => parent?.proxy;
      this.object[PRINT_KEY] = (v) => v != null ? `${v}` : "";
      this.object[VALUE_KEY] = (key) => {
        let scope = this;
        let value = void 0;
        while (scope && !value) {
          value = scope.values.get(key);
          scope = scope.parent;
        }
        return value instanceof Value ? value : void 0;
      };
    }
    clone(cloneIndex) {
      return new _Scope(this.ctx, this.parent, this.props, cloneIndex);
    }
    dispose() {
      if (this.inited) {
        this.callDelegate(WILL_VALUE_PREFIX + "dispose");
      }
      this.unlinkValues();
      while (this.children.length > 0) {
        this.children.pop().dispose();
      }
      if (this.parent) {
        const i = this.parent.children.indexOf(this);
        i >= 0 && this.parent.children.splice(i, 1);
        if (!this.isClone && this.props.name) {
          this.parent.values.get(this.props.name)?.unlink();
          this.parent.values.delete(this.props.name);
          delete this.parent.object[this.props.name];
        }
      }
      if (this.inited) {
        this.callDelegate(DID_VALUE_PREFIX + "dispose");
      }
      this.inited = false;
    }
    unlinkValues() {
      this.values.forEach((v) => v.unlink());
      this.children.forEach((s) => s.unlinkValues());
    }
    linkValues() {
      this.values.forEach((v) => v.link());
      this.children.forEach((s) => s.linkValues());
    }
    updateValues() {
      if (!this.inited) {
        this.callDelegate(WILL_VALUE_PREFIX + "init");
      }
      this.values.forEach((v) => this.proxy[v.key]);
      this.children.forEach((s) => s.updateValues());
      if (!this.inited) {
        this.callDelegate(DID_VALUE_PREFIX + "init");
      }
      this.inited = true;
    }
    getReplicator() {
      this.replicator || (this.replicator = new Replicator(this));
      return this.replicator;
    }
    loadChildren(props) {
      props.forEach((p) => this.ctx.loadScope(this, p));
    }
    callDelegate(name) {
      const d = this.proxy[name];
      d && d();
    }
    lookup(target, prop) {
      let ret = target[prop];
      if (ret === void 0) {
        for (let scope = target.$scope; scope; scope = scope.props.isolate ? null : scope.parent) {
          if ((ret = scope.object[prop]) !== void 0) {
            break;
          }
        }
      }
      return ret;
    }
    initHandler() {
      return {
        get: (target, prop, receiver) => {
          let ret = this.lookup(target, prop);
          if (ret instanceof Value) {
            ret = ret.get();
          }
          return ret;
        },
        set: (target, prop, val, receiver) => {
          const i = this.lookup(target, prop);
          if (i instanceof Value) {
            i.set(val);
            return true;
          }
          return false;
        },
        apply: (target, thisArg, argumentsList) => {
          return target.apply(this.proxy, argumentsList);
        }
      };
    }
    initValues() {
      const ret = /* @__PURE__ */ new Map();
      if (this.props.values) {
        for (let key of Reflect.ownKeys(this.props.values)) {
          if (typeof key === "string") {
            const value = new Value(this, key, this.props.values[key]);
            this.object[key] = value;
            ret.set(key, value);
          }
        }
      }
      return ret;
    }
  };
  var Replicator = class {
    constructor(scope) {
      this.scope = scope;
    }
    dataValueCB(v) {
      if (Array.isArray(v) && !this.scope.isClone) {
        return this.replicate(v);
      }
      if (this.clones?.length) {
        this.removeClones(0);
      }
      return v;
    }
    replicate(vv) {
      !this.clones && (this.clones = []);
      let offset = 0, length = vv.length;
      let ci = 0, di = offset;
      for (; di < offset + length - 1; ci++, di++) {
        if (ci < this.clones.length) {
          this.clones[ci].proxy[DATA_KEY] = vv[di];
        } else {
          const clone = this.scope.clone(ci);
          this.clones.push(clone);
          const v = vv[di];
          clone.values.get(DATA_KEY).props.exp = function() {
            return v;
          };
          this.scope.ctx.refresh(clone, false);
        }
      }
      this.removeClones(length - 1);
      return length > 0 ? vv[offset + length - 1] : null;
    }
    removeClones(maxCount) {
      if (this.clones) {
        while (this.clones.length > maxCount) {
          this.clones.pop().dispose();
        }
      }
    }
  };

  // src/runtime/core/context.ts
  var DATA_KEY = "data";
  var NAME_KEY = "$name";
  var SCOPE_KEY = "$scope";
  var OUTER_KEY = "$outer";
  var PRINT_KEY = "$print";
  var VALUE_KEY = "$value";
  var Context2 = class {
    constructor(props) {
      this.props = props;
      this.scopes = /* @__PURE__ */ new Map();
      this.cycle = 0;
      this.refreshLevel = this.pushLevel = 0;
    }
    load(props) {
      this.root = this.loadScope(null, props);
      return this;
    }
    refresh(scope, nextCycle = true) {
      this.refreshLevel++;
      try {
        nextCycle && this.cycle++;
        scope || (scope = this.root);
        scope?.unlinkValues();
        scope?.linkValues();
        scope?.updateValues();
      } catch (err) {
        console.error("Context.refresh()", err);
      }
      this.refreshLevel--;
      return this;
    }
    loadScope(parent, props) {
      const ret = this.scopeFactory(parent, props);
      this.scopes.set(props.id, ret);
      props.children && ret.loadChildren(props.children);
      return ret;
    }
    scopeFactory(parent, props) {
      return new Scope(this, parent, props);
    }
  };

  // src/runtime/web/util/dom-util.ts
  var ELEMENT_NODE = 1;
  var TEXT_NODE = 3;
  var COMMENT_NODE = 8;

  // src/runtime/web/value.ts
  var WebValue = class extends Value {
    constructor(scope, key, props) {
      super(scope, key, props);
      if (key.startsWith(ATTR_VALUE_PREFIX)) {
        const name = key.substring(ATTR_VALUE_PREFIX.length);
        if (name === "class") {
          this.classParts = /* @__PURE__ */ new Set();
          this.cb = (v) => this.attrClassCB(name, v);
        } else if (name === "style") {
          this.styleParts = /* @__PURE__ */ new Map();
          this.cb = (v) => this.attrStyleCB(name, v);
        } else {
          this.cb = (v) => this.attrCB(name, v);
        }
      } else if (key.startsWith(CLASS_VALUE_PREFIX)) {
        const name = key.substring(CLASS_VALUE_PREFIX.length);
        this.cb = (v) => this.classCB(name, v);
      } else if (key.startsWith(STYLE_VALUE_PREFIX)) {
        const name = key.substring(STYLE_VALUE_PREFIX.length);
        this.cb = (v) => this.styleCB(name, v);
      } else if (key.startsWith(TEXT_VALUE_PREFIX)) {
        const id = key.substring(TEXT_VALUE_PREFIX.length);
        this.cb = (v) => this.textCB(id, v);
      }
    }
    get webScope() {
      return this.scope;
    }
    attrCB(k, v) {
      const e = this.webScope.dom;
      if (v != null) {
        e.setAttribute(k, `${v.trim()}`);
      } else {
        e.removeAttribute(k);
      }
      return v;
    }
    attrClassCB(k, v) {
      const e = this.webScope.dom;
      const p1 = this.classParts;
      const p2 = new Set(`${v || ""}`.trim().split(/\s+/));
      p1.forEach((v2) => !p2.has(v2) && e.classList.remove(v2));
      p2.forEach((v2) => !p1.has(v2) && e.classList.add(v2));
      this.classParts = p2;
      return v;
    }
    classCB(k, v) {
      const e = this.webScope.dom;
      !!v ? e.classList.add(k) : e.classList.remove(k);
      return v;
    }
    attrStyleCB(k, v) {
      const e = this.webScope.dom;
      const p1 = this.styleParts;
      const p2 = /* @__PURE__ */ new Map();
      (v || "").trim().split(/\s*;\s*/).forEach((s) => {
        const p = s.split(/\s*:\s*/);
        p.length > 1 && p[0] && p[1] && p2.set(p[0], p[1]);
      });
      p2.forEach((val, key) => !p1.has(key) && e.style.setProperty(key, val));
      p1.forEach((val, key) => !p2.has(key) && e.style.removeProperty(key));
      this.styleParts = p2;
      return v;
    }
    styleCB(k, v) {
      const e = this.webScope.dom;
      v = v ? `${v}`.trim() : null;
      if (v) {
        e.style.setProperty(k, v);
      } else {
        e.style.removeProperty(k);
      }
      return v;
    }
    textCB(id, v) {
      const n = this.webScope.texts.get(id);
      n && (n.nodeValue = v != null ? `${v}` : "");
      return v;
    }
  };

  // src/runtime/web/scope.ts
  var WebScope = class _WebScope extends Scope {
    constructor(ctx, parent, props, cloneIndex) {
      super(ctx, parent, props, cloneIndex);
      this.texts = /* @__PURE__ */ new Map();
      this.dom = this.initDom();
      if (!parent || props.isolate) {
        const win = ctx.win;
        this.object["window"] = win;
        this.object["setTimeout"] = (fn, ms) => {
          return win.setTimeout.apply(win, [fn, ms]);
        };
        this.object["setInterval"] = (fn, ms) => {
          return win.setInterval.apply(win, [fn, ms]);
        };
      }
    }
    clone(cloneIndex) {
      const e = this.dom.cloneNode(true);
      e.setAttribute(ID_DATA_ATTR, e.getAttribute(ID_DATA_ATTR) + `.${cloneIndex}`);
      this.dom.parentNode?.insertBefore(e, this.dom);
      return new _WebScope(this.webCtx, this.webParent, this.props, cloneIndex);
    }
    dispose(unlinkDOM = true) {
      this.disposeListeners();
      unlinkDOM && this.dom.remove();
      super.dispose();
    }
    get webCtx() {
      return this.ctx;
    }
    get webParent() {
      return this.parent ? this.parent : null;
    }
    loadChildren(props) {
      if (this.dom.tagName === "TEMPLATE") {
        return;
      }
      super.loadChildren(props);
    }
    initValues() {
      const ret = /* @__PURE__ */ new Map();
      if (!this.parent) {
        this.object["window"] = this.webCtx.win;
      }
      if (this.props.values) {
        for (let key of Reflect.ownKeys(this.props.values)) {
          if (typeof key === "string") {
            const value = new WebValue(this, key, this.props.values[key]);
            this.object[key] = value;
            ret.set(key, value);
          }
        }
      }
      return ret;
    }
    initDom() {
      const root = this.webParent ? this.webParent.dom : this.webCtx.doc;
      const ret = root.querySelector(`[${ID_DATA_ATTR}='${this.id}']`);
      const collect = (e) => {
        for (let n of e.childNodes) {
          if (n.nodeType === COMMENT_NODE && n.nodeValue?.startsWith(TEXT_MARKER1_PREFIX)) {
            const key = n.nodeValue.substring(TEXT_MARKER1_PREFIX.length);
            let val = n.nextSibling;
            if (!val || val.nodeType !== TEXT_NODE) {
              const t = e.ownerDocument.createTextNode("");
              val ? e.insertBefore(t, val) : e.appendChild(t);
              val = t;
            }
            this.texts.set(key, val);
          } else if (n.nodeType === ELEMENT_NODE && !n.hasAttribute(ID_DATA_ATTR)) {
            collect(n);
          }
        }
      };
      collect(ret);
      for (let key of this.values.keys()) {
        if (key.startsWith(EVENT_VALUE_PREFIX2)) {
          const id = key.substring(EVENT_VALUE_PREFIX2.length);
          ret.addEventListener(id, (ev) => this.proxy[key]());
        }
      }
      return ret;
    }
    addListener(target, type, callback, options) {
      const listener = { target, type, callback, options };
      this.listeners ? this.listeners.push(listener) : this.listeners = [listener];
    }
    removeListener(target, type, callback, options) {
      const listener = { target, type, callback, options };
      const i = this.listeners ? this.listeners.indexOf(listener) : -1;
      i >= 0 && this.listeners?.splice(i, 1);
    }
    disposeListeners() {
      while (this.listeners?.length) {
        let l = this.listeners.pop();
        l.target.removeEventListener(l.type, l.callback, l.options);
      }
    }
  };

  // src/runtime/web/context.ts
  var GLOBAL_NAME = "pagelogic";
  var LOGIC_ATTR_PREFIX = ":";
  var LOGIC_NAME_ATTR = LOGIC_ATTR_PREFIX + "aka";
  var CLASS_VALUE_PREFIX = "class$";
  var STYLE_VALUE_PREFIX = "style$";
  var EVENT_VALUE_PREFIX2 = "on$";
  var DID_VALUE_PREFIX = "did$";
  var WILL_VALUE_PREFIX = "will$";
  var ATTR_VALUE_PREFIX = "attr$";
  var TEXT_VALUE_PREFIX = "text$";
  var ID_DATA_ATTR = "data-id";
  var TEXT_MARKER1_PREFIX = "-t";
  var WebContext2 = class extends Context2 {
    constructor(win, doc, props) {
      super(props);
      this.win = win;
      this.doc = doc;
    }
    scopeFactory(parent, props) {
      return new WebScope(this, parent, props);
    }
    // ---------------------------------------------------------------------------
    // events
    // ---------------------------------------------------------------------------
    initEvents() {
      const origAdd = EventTarget.prototype.addEventListener;
      const origRemove = EventTarget.prototype.removeEventListener;
      const lookupScope = (e) => {
        if (e.hasAttribute) {
          while (e && !e.hasAttribute(ID_DATA_ATTR)) {
            e = e.parentElement;
          }
          if (e && e.getAttribute) {
            return this.scopes.get(e.getAttribute(ID_DATA_ATTR));
          }
        }
        return null;
      };
      EventTarget.prototype.addEventListener = function(type, callback, options) {
        const scope = lookupScope(this);
        scope && scope.addListener(this, type, callback, options);
        origAdd.call(this, type, callback, options);
      };
      EventTarget.prototype.removeEventListener = function(type, callback, options) {
        const scope = lookupScope(this);
        scope && scope.removeListener(this, type, callback, options);
        origRemove.call(this, type, callback, options);
      };
    }
  };

  // src/runtime/web/client.ts
  window[GLOBAL_NAME] = {
    init: (props) => {
      const ctx = new WebContext2(window, window.document, {}).load(props).refresh();
      window[GLOBAL_NAME] = ctx.root?.proxy;
    }
  };
})();
