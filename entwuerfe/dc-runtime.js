/* Minimaler Renderer für die exportierten Claude-Design-Entwürfe.
   Unterstützt {{platzhalter}}, <sc-for>, <sc-if> und onClick-Handler. */
class DCLogic {
  constructor() { this.props = {}; this.state = null; }
  setState(patch) { this.state = Object.assign({}, this.state || {}, patch); dcRender(); }
  forceUpdate() { dcRender(); }
}
let dcInst, dcRoot, dcTpl;
const DC_WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;
function dcGet(scope, path) {
  path = path.trim();
  if (path === 'true') return true;
  if (path === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), scope);
}
function dcInterp(s, scope) {
  return s.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (m, p) => { const v = dcGet(scope, p); return v == null ? '' : String(v); });
}
function dcProc(node, scope, out) {
  if (node.nodeType === 3) { out.appendChild(document.createTextNode(dcInterp(node.nodeValue, scope))); return; }
  if (node.nodeType !== 1) return;
  const tag = node.localName;
  if (tag === 'sc-for') {
    const list = dcGet(scope, node.getAttribute('list').match(DC_WHOLE)[1]) || [];
    const as = node.getAttribute('as') || 'item';
    list.forEach((it, i) => {
      const s = Object.create(scope); s[as] = it; s.$index = i;
      node.childNodes.forEach(c => dcProc(c, s, out));
    });
    return;
  }
  if (tag === 'sc-if') {
    if (dcGet(scope, node.getAttribute('value').match(DC_WHOLE)[1])) node.childNodes.forEach(c => dcProc(c, scope, out));
    return;
  }
  const el = document.createElementNS(node.namespaceURI, tag);
  for (const a of Array.from(node.attributes)) {
    if (a.name.startsWith('hint-')) continue;
    const whole = a.value.match(DC_WHOLE);
    if (a.name.startsWith('on') && whole) {
      const fn = dcGet(scope, whole[1]);
      if (typeof fn === 'function') el.addEventListener(a.name.slice(2).toLowerCase(), fn);
      continue;
    }
    el.setAttribute(a.name, dcInterp(a.value, scope));
  }
  node.childNodes.forEach(c => dcProc(c, scope, el));
  out.appendChild(el);
}
function dcRender() {
  const open = Array.from(dcRoot.querySelectorAll('details')).map(d => d.open);
  const frag = document.createDocumentFragment();
  const vals = dcInst.renderVals();
  dcTpl.content.childNodes.forEach(c => dcProc(c, vals, frag));
  dcRoot.replaceChildren(frag);
  dcRoot.querySelectorAll('details').forEach((d, i) => { if (open[i]) d.open = true; });
}
function mount(C) {
  dcInst = new C();
  dcTpl = document.getElementById('dc-tpl');
  dcRoot = document.getElementById('dc-root');
  dcRender();
  if (location.hash.length > 1) {
    const t = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (t) t.scrollIntoView();
  }
}
