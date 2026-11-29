<script setup lang="ts">
import { defineComponent, h, onMounted, onUnmounted, ref } from "vue"
import { AffinoDockview, AffinoSplitPane, AffinoSplitView, createDockviewEngine, type DockLayout, type DockviewEngine } from "@affino/dockview-vue"
import "@affino/dockview-vue/style.css"

type SplitApi = { engine: DockviewEngine; setPreferredSize: (index: number, size: { mode: "fixed" | "flex"; value: number; min?: number; max?: number }) => unknown; resizeChild: (index: number, size: number) => unknown; equalize: () => unknown; reset: () => unknown }
const basic = ref<SplitApi | null>(null)
const stressHeight = ref(420)
const savedLayout = ref("")
const draft = ref("Unsaved field value")
const scrollPosition = ref(0)
const mounts = ref(0)
const unmounts = ref(0)
const counter = ref(0)
const dockLayoutChanges = ref(0)
const dockRejection = ref("")
const dockMounts = ref(0)
const dockUnmounts = ref(0)
const dockSavedLayout = ref("")
const dockDefaultLayout: DockLayout = { version: 1, root: { id: "workspace-root", type: "split", axis: "x", children: [
  { id: "explorer-group", type: "tabs", panelIds: ["explorer"], activePanelId: "explorer" },
  { id: "center-stack", type: "split", axis: "y", children: [
    { id: "editor-group", type: "tabs", panelIds: ["editor", "validation", "chat"], activePanelId: "editor" },
    { id: "output-group", type: "tabs", panelIds: ["output"], activePanelId: "output" },
  ], sizes: [{ mode: "flex", value: 3, min: 180 }, { mode: "fixed", value: 150, min: 100 }] },
  { id: "inspector-group", type: "tabs", panelIds: ["inspector", "insert", "ports", "search"], activePanelId: "inspector" },
  { id: "restricted-group", type: "tabs", panelIds: ["locked"], activePanelId: "locked", acceptsPanels: false },
], sizes: [{ mode: "fixed", value: 190, min: 140, max: 300 }, { mode: "flex", value: 3, min: 360 }, { mode: "fixed", value: 300, min: 220, max: 440 }, { mode: "flex", value: 1, min: 140 }] } }
const dockPanelDefinitions = [
  { id: "explorer", title: "Explorer" }, { id: "editor", title: "Network Model" }, { id: "validation", title: "Validation" },
  { id: "chat", title: "Engineering Chat", allowedDockPositions: ["center", "bottom"] as const }, { id: "output", title: "Output" },
  { id: "inspector", title: "Inspector" }, { id: "insert", title: "Insert Equipment" }, { id: "ports", title: "Ports" }, { id: "search", title: "Search" },
  { id: "locked", title: "Read-only Reference", movable: false, collapsible: false, maximizable: false },
  { id: "late-panel", title: "Late panel" },
]
const dockEngine = createDockviewEngine({ layout: dockDefaultLayout, panels: dockPanelDefinitions })
declare global { interface Window { __affinoDockviewDemoEngine?: DockviewEngine } }
if (import.meta.env.DEV && typeof window !== "undefined") window.__affinoDockviewDemoEngine = dockEngine
const dockComponents = Object.fromEntries(dockPanelDefinitions.map(({ id, title }) => [id, defineComponent({
  name: `DockPanel_${id}`,
  setup() {
    const localDraft = ref(`${title} draft`), localCounter = ref(0), localScroll = ref(0)
    onMounted(() => dockMounts.value++)
    onUnmounted(() => dockUnmounts.value++)
    return () => h("article", { class: "dock-panel-content", "data-dock-content": id }, [
      h("h3", title), h("label", ["Unsaved panel value ", h("input", { "data-dock-input": id, value: localDraft.value, onInput: (event: Event) => { localDraft.value = (event.target as HTMLInputElement).value } })]),
      h("button", { onClick: () => localCounter.value++ }, `Panel counter ${localCounter.value}`),
      h("p", `Local state: ${localDraft.value}`),
      h("div", { class: "dock-scroll-content", onScroll: (event: Event) => { localScroll.value = (event.target as HTMLElement).scrollTop }, "data-scroll-panel": id }, Array.from({ length: 24 }, (_, index) => h("p", { key: index }, `${title} scroll row ${index + 1} · ${localScroll.value}px`))),
    ])
  },
})]))
const independentEngine = createDockviewEngine({ layout: { version: 1, root: { id: "independent-root", type: "split", axis: "x", children: [
  { id: "independent-left", type: "tabs", panelIds: ["mini-a", "mini-b"], activePanelId: "mini-a" },
  { id: "independent-right", type: "tabs", panelIds: ["mini-c"], activePanelId: "mini-c" },
], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] } }, panels: [
  { id: "mini-a", title: "Mini A" }, { id: "mini-b", title: "Mini B" }, { id: "mini-c", title: "Mini C" },
] })
const independentComponents = Object.fromEntries(["mini-a", "mini-b", "mini-c"].map(id => [id, defineComponent({ setup: () => () => h("div", { class: "mini-panel" }, `Independent ${id}`) })]))
const lifecycleIds = Array.from({ length: 16 }, (_, index) => `document-${index + 1}`)
const lifecycleEngine = createDockviewEngine({ layout: { version: 1, root: { id: "lifecycle-group", type: "tabs", panelIds: lifecycleIds.slice(0, 15), activePanelId: lifecycleIds[0]! } }, panels: lifecycleIds.map((id, index) => ({ id, type: "mock-document", title: index === 3 ? "Very long engineering document title · Substation 04" : `Document ${index + 1}`, closable: true })) })
const documentPanel = defineComponent({ props: { panelId: { type: String, required: true } }, setup(props) { const value = ref(`Draft in ${props.panelId}`), count = ref(0); onMounted(() => lifecycleMounts.value++); onUnmounted(() => lifecycleUnmounts.value++); return () => h("article", { class: "dock-panel-content" }, [h("h3", props.panelId), h("label", ["Unsaved draft ", h("input", { value: value.value, onInput: (event: Event) => { value.value = (event.target as HTMLInputElement).value } })]), h("button", { onClick: () => count.value++ }, `Counter ${count.value}`), h("p", "Each stable panel ID owns separate draft and counter state.")]) } })
const lifecycleComponents = Object.fromEntries(lifecycleIds.map(id => [id, defineComponent({ setup: () => () => h(documentPanel, { panelId: id }) })]))
const lifecyclePolicies = { "document-2": "lazy", "document-3": "active-only" } as const
const lifecycleMounts = ref(0), lifecycleUnmounts = ref(0), rejectLifecycleClose = ref(true), dynamicTitle = ref(1)
function openNextDocument() { const id = lifecycleIds[15]!; if (!lifecycleEngine.getPanelDefinition(id)) lifecycleEngine.registerPanel({ id, type: "mock-document", title: `Document ${id}` }); lifecycleEngine.dispatch({ type: "openPanel", panelId: id, groupId: "lifecycle-group" }) }
function updateDocumentTitle() { const id = lifecycleIds[dynamicTitle.value++ % 15]!; lifecycleEngine.updatePanelMetadata(id, { title: `Renamed ${dynamicTitle.value}`, dirty: dynamicTitle.value % 2 === 0 }) }
async function confirmDocumentClose() { return !rejectLifecycleClose.value }
function saveDockLayout() { dockSavedLayout.value = dockEngine.serialize() }
function restoreDockLayout() { if (dockSavedLayout.value) dockEngine.restore(dockSavedLayout.value) }
function resetDockLayout() { dockEngine.reset(); dockRejection.value = "" }
function collapseExplorer(size = 28) { dockEngine.dispatch({ type: "collapseRegion", nodeId: "explorer-group", size }) }
function expandExplorer() { dockEngine.dispatch({ type: "expandRegion", nodeId: "explorer-group" }) }
function maximizeInspector() { dockEngine.dispatch({ type: "maximizeGroup", groupId: "inspector-group" }) }
function restorePresentation() { dockEngine.dispatch({ type: "restorePresentation" }) }
function openLatePanel() { dockEngine.dispatch({ type: "openPanel", panelId: "late-panel" }) }
onUnmounted(() => { if (typeof window !== "undefined" && window.__affinoDockviewDemoEngine === dockEngine) delete window.__affinoDockviewDemoEngine; dockEngine.dispose(); independentEngine.dispose(); lifecycleEngine.dispose() })

const PanelCard = defineComponent({ props: { title: { type: String, required: true } }, setup(props, { slots }) { return () => h("article", { class: "panel-card" }, [h("h3", props.title), ...(slots.default?.() ?? [])]) } })
const TreeRows = defineComponent({ setup() { return () => h("ul", { class: "tree-rows" }, ["Distribution", "Feeders", "Protection", "Substation 04"].map((row, index) => h("li", { key: row, style: { paddingLeft: `${index * 10}px` } }, row))) } })

const StatefulPanel = defineComponent({
  name: "DockviewStatefulPanel",
  setup() { onMounted(() => mounts.value++); onUnmounted(() => unmounts.value++); return () => h("div", { class: "stateful-panel" }, [h("label", ["Unsaved form value ", h("input", { value: draft.value, onInput: (event: Event) => { draft.value = (event.target as HTMLInputElement).value } })]), h("button", { onClick: () => counter.value++ }, `Counter ${counter.value}`), h("div", { class: "scroll-content", onScroll: (event: Event) => { scrollPosition.value = (event.target as HTMLElement).scrollTop } }, Array.from({ length: 36 }, (_, index) => h("p", { key: index }, `Scrollable state row ${index + 1}`)))]) },
})

function setPreferred(width: number) { basic.value?.setPreferredSize(0, { mode: "fixed", value: width, min: 150, max: 420 }) }
function save() { if (basic.value) savedLayout.value = basic.value.engine.serialize() }
function restore() { if (basic.value && savedLayout.value) basic.value.engine.restore(savedLayout.value) }
function reset() { basic.value?.reset() }
</script>

<template>
  <main class="dockview-playground">
    <header class="intro">
      <p class="eyebrow">Affino Dockview · Split View</p>
      <h1>Resizable workspace foundation</h1>
      <p>Every example uses the public Core-backed Split View components. Resize preferences survive container changes; infeasible minimum constraints are reported by Core and compressed only in resolved geometry.</p>
    </header>

    <section class="example-card">
      <div class="section-heading"><div><p class="eyebrow">A · Basic split</p><h2>Two panels</h2></div><span>fixed preference + flexible remainder</span></div>
      <AffinoSplitView ref="basic" class="demo-split basic-split" axis="x" :splitter-size="5" :splitter-hit-size="18">
        <AffinoSplitPane id="basic-explorer" :size="{ mode: 'fixed', value: 250, min: 150, max: 420 }"><PanelCard title="Explorer"><p>A preferred 250 px pane, constrained to 150–420 px.</p><p>Drag the divider or focus it and use arrow keys.</p></PanelCard></AffinoSplitPane>
        <AffinoSplitPane id="basic-editor" :size="{ mode: 'flex', value: 1, min: 180 }"><PanelCard title="Main workspace"><p>Flexible remaining space.</p><p>The flexible sizing mode stays flexible when the Explorer is resized.</p><svg class="content-svg" viewBox="0 0 120 36" aria-label="SVG content sample"><rect x="2" y="2" width="116" height="32" rx="5" fill="#e6edf8" stroke="#6478a8"/><circle cx="24" cy="18" r="7" fill="#6478a8"/><text x="42" y="22">Canvas neighbor</text></svg><canvas class="content-canvas" width="160" height="36" aria-label="Canvas content sample" /></PanelCard></AffinoSplitPane>
      </AffinoSplitView>
      <div class="button-row"><button @click="setPreferred(300)">Set Explorer to 300 px</button><button @click="basic?.equalize()">Equalize</button><button @click="basic?.reset()">Restore defaults</button><button @click="save">Serialize</button><button :disabled="!savedLayout" @click="restore">Restore serialized layout</button><button @click="reset">Reset</button><code v-if="savedLayout">{{ savedLayout.length }} characters saved</code></div>
    </section>

    <section class="example-card">
      <div class="section-heading"><div><p class="eyebrow">B · Three columns</p><h2>Desktop application layout</h2></div><span>fixed Explorer · flexible editor · preferred Inspector</span></div>
      <AffinoSplitView class="demo-split three-column" axis="x">
        <AffinoSplitPane id="ide-explorer" :size="{ mode: 'fixed', value: 250, min: 180, max: 360 }"><PanelCard title="Project Explorer"><TreeRows /></PanelCard></AffinoSplitPane>
        <AffinoSplitPane id="ide-editor" :size="{ mode: 'flex', value: 1, min: 280 }"><PanelCard title="Workspace"><div class="editor-mock"><span>01</span> export function solve(input: Network) {<br><span>02</span> &nbsp; return validate(input)<br><span>03</span> }</div></PanelCard></AffinoSplitPane>
        <AffinoSplitPane id="ide-inspector" :size="{ mode: 'fixed', value: 330, min: 240, max: 460 }"><PanelCard title="Inspector"><label>Component <input value="Feeder 04" /></label><label>Nominal voltage <input value="11 kV" /></label><label>State <select><option>In service</option></select></label></PanelCard></AffinoSplitPane>
      </AffinoSplitView>
    </section>

    <section class="example-card">
      <div class="section-heading"><div><p class="eyebrow">C · Nested splits</p><h2>Independent inner workspaces</h2></div><span>each nested SplitView owns its own Core state and gesture</span></div>
      <AffinoSplitView class="demo-split nested-outer" axis="x">
        <AffinoSplitPane id="nested-explorer" :size="{ mode: 'fixed', value: 220, min: 160 }"><PanelCard title="Explorer"><TreeRows /></PanelCard></AffinoSplitPane>
        <AffinoSplitPane id="nested-center" :size="{ mode: 'flex', value: 1, min: 300 }"><AffinoSplitView class="nested-inner" axis="y"><AffinoSplitPane id="nested-editor" :size="{ mode: 'flex', value: 1, min: 120 }"><PanelCard title="Editor"><div class="editor-mock">Transformer T-204 · impedance 6.2%</div></PanelCard></AffinoSplitPane><AffinoSplitPane id="nested-output" :size="{ mode: 'fixed', value: 130, min: 80, max: 220 }"><PanelCard title="Output"><p>Validation complete · no blocking issues</p></PanelCard></AffinoSplitPane></AffinoSplitView></AffinoSplitPane>
        <AffinoSplitPane id="nested-sidebar" :size="{ mode: 'fixed', value: 300, min: 230 }"><AffinoSplitView class="nested-inner" axis="y"><AffinoSplitPane id="nested-properties" :size="{ mode: 'flex', value: 1, min: 130 }"><PanelCard title="Properties"><p>Panel-local vertical split.</p></PanelCard></AffinoSplitPane><AffinoSplitPane id="nested-chat" :size="{ mode: 'fixed', value: 180, min: 120 }"><PanelCard title="Chat"><p>Independent nested workspace state.</p></PanelCard></AffinoSplitPane></AffinoSplitView></AffinoSplitPane>
      </AffinoSplitView>
    </section>

    <section class="example-card lifecycle-example">
      <div class="section-heading"><div><p class="eyebrow">D · Dynamic panels and overflow</p><h2>Registered document instances</h2></div><span>15 tabs · shared component type · stable instance IDs</span></div>
      <p>Use the native accessible tab selector at the end of the header to reach tabs when the row is narrow. Eager is the default; Document 2 is lazy and Document 3 is active-only. Close confirmation is application-owned.</p>
      <div class="button-row"><button @click="openNextDocument">Open document 16</button><button @click="updateDocumentTitle">Rename active metadata</button><button @click="rejectLifecycleClose = !rejectLifecycleClose">Close guard: {{ rejectLifecycleClose ? 'reject' : 'accept' }}</button><span>mounts {{ lifecycleMounts }} · unmounts {{ lifecycleUnmounts }}</span></div>
      <AffinoDockview class="lifecycle-dockview" :engine="lifecycleEngine" :panels="lifecycleComponents" :render-policies="lifecyclePolicies" workspace-id="lifecycle-playground" :before-close="confirmDocumentClose" />
    </section>

    <section class="example-card">
      <div class="section-heading"><div><p class="eyebrow">D · Constraint stress</p><h2>Resize the containing region</h2></div><label>Height <input v-model.number="stressHeight" type="range" min="220" max="560" step="20"> {{ stressHeight }} px</label></div>
      <div class="stress-frame" :style="{ height: `${stressHeight}px` }"><AffinoSplitView class="stress-split" axis="x"><AffinoSplitPane id="stress-a" :size="{ mode: 'flex', value: 1, min: 180, max: 260 }"><PanelCard title="Flexible · max 260"><p>Releases extra room after reaching maximum.</p></PanelCard></AffinoSplitPane><AffinoSplitPane id="stress-b" :size="{ mode: 'fixed', value: 220, min: 160, max: 300 }"><PanelCard title="Preferred · 220 px"><p>Fixed preference clamps between min and max.</p></PanelCard></AffinoSplitPane><AffinoSplitPane id="stress-c" :size="{ mode: 'flex', value: 2, min: 160, max: 520 }"><PanelCard title="Flexible · weight 2"><p>Absorbs redistributed flexible space.</p></PanelCard></AffinoSplitPane></AffinoSplitView></div>
      <p class="hint">Try a narrow browser or a short container. Core exposes feasibility and compression diagnostics while keeping preferred sizing unchanged.</p>
    </section>

    <section class="example-card">
      <div class="section-heading"><div><p class="eyebrow">E · Component state</p><h2>Stateful content during resize</h2></div><span>mounted {{ mounts }} · unmounted {{ unmounts }} · scroll {{ scrollPosition }} px</span></div>
      <AffinoSplitView class="demo-split state-split" axis="x"><AffinoSplitPane id="stateful" :size="{ mode: 'fixed', value: 380, min: 250, max: 520 }"><StatefulPanel /></AffinoSplitPane><AffinoSplitPane id="state-help" :size="{ mode: 'flex', value: 1 }"><PanelCard title="State diagnostics"><p>Type into the form, scroll the left panel, and resize. The unsaved text, counter, scroll position, and mounted instance should remain intact.</p><p>Draft: {{ draft }}</p><p>Counter: {{ counter }}</p></PanelCard></AffinoSplitPane></AffinoSplitView>
    </section>

    <section class="example-card">
      <div class="section-heading"><div><p class="eyebrow">G · Recursive docking</p><h2>Directional workspace composition</h2></div><span data-testid="dock-layout-changes">{{ dockLayoutChanges }} committed changes · panels mounted {{ dockMounts }} / unmounted {{ dockUnmounts }}</span></div>
      <p class="hint">Drag a tab beyond its header to reveal center and directional zones. The inner Dockview has its own workspace boundary inside the resizable outer Explorer pane.</p>
      <div class="dock-workspace-layout">
        <AffinoSplitView class="dock-outer-split" axis="x" :splitter-size="5" :splitter-hit-size="18">
          <AffinoSplitPane id="outer-navigation" :size="{ mode: 'fixed', value: 190, min: 140, max: 300 }"><PanelCard title="Outer workspace"><p>This outer pane is a normal Split View region.</p><p>Docking stays scoped to the workspace beside it.</p></PanelCard></AffinoSplitPane>
          <AffinoSplitPane id="inner-workspace" :size="{ mode: 'flex', value: 1, min: 360 }"><AffinoDockview class="directional-dockview" :engine="dockEngine" :panels="dockComponents" workspace-id="split-playground" @layout-change="dockLayoutChanges++" @dock-rejected="dockRejection = $event.reason" /></AffinoSplitPane>
        </AffinoSplitView>
      </div>
      <div class="button-row"><button @click="collapseExplorer()">Collapse Explorer to rail</button><button @click="collapseExplorer(0)">Collapse Explorer to zero</button><button @click="expandExplorer">Expand Explorer</button><button @click="maximizeInspector">Maximize Inspector</button><button @click="openLatePanel">Open panel in maximized group</button><button @click="restorePresentation">Restore presentation</button><button data-testid="dock-reset" @click="resetDockLayout">Reset docking layout</button><button data-testid="dock-save" @click="saveDockLayout">Serialize docking layout</button><button data-testid="dock-restore" :disabled="!dockSavedLayout" @click="restoreDockLayout">Restore docking layout</button><code v-if="dockSavedLayout">{{ dockSavedLayout.length }} characters saved</code><span v-if="dockRejection" role="status">Rejected: {{ dockRejection }}</span></div>
      <p class="hint">Read-only Reference cannot move. The restricted group rejects incoming panels. Chat accepts only center and bottom docking. Infeasible resolved previews are marked with the documented warning color.</p>
      <div class="independent-workspace"><p>Independent Dockview instance with custom group headers and its own engine and group IDs.</p><AffinoDockview class="independent-dockview" :engine="independentEngine" :panels="independentComponents" workspace-id="independent-playground"><template #groupHeader="header"><div class="affino-dock-tabs" v-bind="header.tablistProps"><button v-for="tab in header.tabs" :key="tab.panelId" v-bind="tab.bindings">{{ tab.title }}</button></div><div class="affino-dock-header-actions"><button type="button" :aria-label="`Maximize ${header.groupId}`" @click="header.actions.maximize()">□</button><button type="button" :aria-label="`Restore ${header.groupId}`" @click="header.actions.restore()">↙</button></div></template></AffinoDockview></div>
    </section>
  </main>
</template>

<style scoped>
.dockview-playground{padding:24px;display:flex;flex-direction:column;gap:18px;color:#23333a;background:#f3f6f5;font:14px/1.45 system-ui,sans-serif}.intro{max-width:920px}.intro h1{margin:4px 0;font-size:28px}.intro p:last-child,.hint{color:#61716f}.eyebrow{margin:0;color:#526ad3;font-size:11px;font-weight:750;letter-spacing:.1em;text-transform:uppercase}.example-card{padding:16px;border:1px solid #d5deda;border-radius:10px;background:#fff;box-shadow:0 2px 8px #1c2c3010}.section-heading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:12px;color:#67777a;font-size:12px}.section-heading h2{margin:2px 0;color:#263b42;font-size:18px}.demo-split{height:250px;border:1px solid #d2dbd7;border-radius:6px}.three-column{height:340px}.nested-outer{height:380px}.nested-inner{height:100%;border:1px solid #d2dbd7}.stress-frame{min-height:220px;max-height:560px;resize:vertical;overflow:hidden;border:1px solid #d2dbd7}.stress-split{height:100%}.state-split{height:270px}.panel-card{box-sizing:border-box;min-height:100%;padding:14px;background:#fbfcfc}.panel-card h3{margin:0 0 12px;font-size:13px;color:#30454b}.panel-card p{margin:8px 0;color:#53656b}.tree-rows{padding-left:14px;line-height:2.1}.editor-mock{height:100%;padding:18px;background:#f4f6fa;color:#273342;font:13px/2 ui-monospace,monospace}.editor-mock span{color:#93a0ac}.panel-card label{display:block;margin:10px 0}.panel-card input,.panel-card select{max-width:100%;padding:5px;border:1px solid #cbd5d1;border-radius:4px}.button-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:12px}.button-row button{padding:6px 9px;border:1px solid #ccd7d3;border-radius:5px;background:#f7faf9;cursor:pointer}.button-row button:hover{background:#e9efed}.button-row code{color:#60716a}.hint{margin-bottom:0}.stateful-panel{height:100%;padding:10px;box-sizing:border-box}.scroll-content{height:140px;overflow:auto;border:1px solid #d5deda;padding:8px}.scroll-content p{margin:5px}.stateful-panel input{padding:5px}.content-svg,.content-canvas{display:block;width:min(100%,220px);height:36px;margin:8px 0;border:1px solid #e0e6e4}
.dock-workspace-layout{height:540px;min-height:440px;border:1px solid #d2dbd7;border-radius:6px;overflow:hidden}.dock-outer-split{height:100%}.dock-panel-content{box-sizing:border-box;height:100%;padding:12px;background:var(--affino-dock-panel-background,#fff);overflow:auto}.dock-panel-content h3{margin:0 0 12px;font-size:13px}.dock-panel-content label{display:block;margin:8px 0}.dock-panel-content input{max-width:100%;padding:5px;border:1px solid #cbd5d1;border-radius:4px}.dock-scroll-content{height:220px;overflow:auto;padding:8px;border:1px solid #d5deda}.dock-scroll-content p{margin:6px 0}.directional-dockview{--affino-dock-border:#cbd5d1;--affino-dock-panel-background:#fff;--affino-dock-active-tab:#e3eaf3;--affino-dock-preview-border:#526ad3;--affino-dock-preview-background:rgb(82 106 211 / 15%)}
.independent-workspace{height:210px;margin-top:14px;padding:10px;border:1px dashed #bac9c2;border-radius:6px}.independent-workspace>p{margin:0 0 8px;color:#61716f;font-size:12px}.independent-dockview{height:170px;--affino-dock-border:#cbd5d1}.mini-panel{padding:12px}
.lifecycle-dockview{height:320px;min-height:240px;border:1px solid #cbd5d1}.lifecycle-example>p{color:#61716f;font-size:13px}
</style>
