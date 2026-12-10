export const APP_EXAMPLE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Project explorer</title>
<style>body{font:14px system-ui;margin:24px;color:#172033;background:#fff}button{padding:8px 12px;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f4f6;padding:16px;border-radius:8px}</style></head>
<body><h1>Project explorer</h1><p>This app receives context and can request the current project.</p>
<button id="load" disabled>Load project</button>
<nav aria-label="App screens"><button id="summary" disabled>Open summary</button> <button id="details" disabled>Open details</button></nav>
<p id="screen" role="status">Current screen: summary</p><pre id="result">Connecting…</pre>
<script>
const protocol = 'langfuse-app/v1';
const result = document.getElementById('result');
const button = document.getElementById('load');
const summary = document.getElementById('summary');
const details = document.getElementById('details');
const screen = document.getElementById('screen');
let channelId;
let targetOrigin = '*';
let sequence = 0;
function showScreen(search) {
  const tab = new URLSearchParams(search).get('tab');
  screen.textContent = 'Current screen: ' + (tab === 'details' ? 'details' : 'summary');
}
function openScreen(tab) {
  parent.postMessage({protocol, type:'request', channelId, requestId:String(++sequence), method:'location.setSearch', params:{search:'?tab=' + tab, history:'push'}}, targetOrigin);
}
window.addEventListener('message', (event) => {
  if (event.source !== parent || event.data?.protocol !== protocol) return;
  const message = event.data;
  if (message.type === 'context') {
    channelId = message.channelId;
    targetOrigin = event.origin === 'null' ? '*' : event.origin;
    result.textContent = JSON.stringify(message.context, null, 2);
    showScreen(message.context.location?.search || '');
    button.disabled = false;
    summary.disabled = !message.context.location;
    details.disabled = !message.context.location;
  }
  if (message.type === 'response' && message.channelId === channelId) {
    result.textContent = JSON.stringify(message.ok ? message.result : message.error, null, 2);
    button.disabled = false;
  }
  if (message.type === 'location' && message.channelId === channelId) showScreen(message.location.search);
});
button.addEventListener('click', () => {
  button.disabled = true;
  parent.postMessage({protocol, type:'request', channelId, requestId:String(++sequence), method:'project.get', params:{}}, targetOrigin);
});
summary.addEventListener('click', () => openScreen('summary'));
details.addEventListener('click', () => openScreen('details'));
parent.postMessage({protocol, type:'ready'}, '*');
</script></body></html>`;

export const APP_AUTHORING_PROMPT = `Build a Langfuse App as one self-contained prebuilt HTML document. Return the HTML only. Bundle all JavaScript, CSS and dependencies inline. Use one classic inline script; no imports, eval, remote assets, event-handler attributes, workers, child frames, forms, navigation or network access. Use system fonts. Set up DOM event handlers from the script. Render values with textContent, never by concatenating data into HTML.

The host protocol is langfuse-app/v1. Listen to message events before posting {protocol:'langfuse-app/v1',type:'ready'} to parent with targetOrigin '*'. Only accept messages whose source is parent and whose protocol matches. The host replies with {protocol,type:'context',channelId,context}. Context contains projectId, app {id,version}, placement {id,surface,target}, viewer {id,name}, and optionally resource {type,id,traceId} and location {search}. Placement target contains only queueId, dashboardId or toolName for that surface, or an empty object for a standalone app. Do not assume resource payloads are available. Keep channelId and use it in later messages. For subsequent messages target the received event.origin (use '*' only if the origin is 'null'). Never include credentials, URLs, headers, app identity or project identity in request params.

Hosted apps may request {protocol,type:'request',channelId,requestId:<unique string>,method:'project.get',params:{}}. Handle {protocol,type:'response',channelId,requestId,ok,result} or {protocol,type:'response',channelId,requestId,ok:false,error}. This is the only supported data read in the internal MVP. External HTTPS apps receive disclosed context and use their own backend; they cannot call project.get.

Standalone apps can request method:'location.setSearch' with params:{search:'?tab=summary',history:'push'} (or 'replace'). Search is app-local: the host stores these parameters under its app_* namespace in the browser URL. Handle {protocol,type:'location',location:{search}} for Back/Forward changes. Query changes preserve the frame and pinned version.

Keep the app usable without network access. Add accessible labels and useful loading/error states. Do not send context or data to telemetry. Save the finished document through Apps → New app or Save version; examples follow this same path.`;
