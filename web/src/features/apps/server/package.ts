import { createHash } from "node:crypto";
import {
  parse as parseHtml,
  serialize,
  type DefaultTreeAdapterMap,
} from "parse5";
import { parse as parseJavaScript } from "acorn";
import { APP_HTML_MAX_BYTES, APP_PROTOCOL } from "../contracts";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];
const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const tags = new Set(
  "html head body title div span p pre code main section article aside header footer nav h1 h2 h3 h4 h5 h6 ul ol li dl dt dd table thead tbody tfoot tr th td caption colgroup col button input label select option textarea canvas img br hr strong em b i small sub sup progress meter details summary style script meta".split(
    " ",
  ),
);
const attributes = new Set(
  "id class lang dir title role style width height tabindex type value placeholder disabled checked selected multiple min max step rows cols for scope colspan rowspan open maxLength"
    .toLowerCase()
    .split(" "),
);
const blockedIdentifiers = new Set([
  "eval",
  "Function",
  "AsyncFunction",
  "GeneratorFunction",
  "Worker",
  "SharedWorker",
  "importScripts",
]);

function invalid(reason: string): never {
  throw new Error(`Unsupported app bundle: ${reason}`);
}

export function scriptPolicy(script: string): string {
  return `'sha256-${createHash("sha256").update(script).digest("base64")}'`;
}

function assertEntryScript(script: string): void {
  let syntax: unknown;
  try {
    syntax = parseJavaScript(script, {
      ecmaVersion: "latest",
      sourceType: "script",
    });
  } catch {
    invalid("the bundled entry must be valid classic JavaScript");
  }
  const pending: unknown[] = [syntax];
  let count = 0;
  while (pending.length > 0) {
    const node = pending.pop();
    if (!node || typeof node !== "object") continue;
    if (++count > 100_000) invalid("JavaScript is too complex");
    const object = node as Record<string, unknown>;
    if (
      object.type === "ImportExpression" ||
      (object.type === "Identifier" &&
        blockedIdentifiers.has(String(object.name)))
    ) {
      invalid(
        "imports, eval, function constructors and workers are not supported",
      );
    }
    for (const value of Object.values(object)) {
      if (Array.isArray(value)) pending.push(...value);
      else if (value && typeof value === "object") pending.push(value);
    }
  }
}

const harden = `"use strict";
for (const name of ["RTCPeerConnection","webkitRTCPeerConnection","mozRTCPeerConnection","RTCDataChannel","RTCIceGatherer"]) {
  try { Object.defineProperty(globalThis,name,{value:undefined,writable:false,configurable:false}); }
  catch { throw new Error("App sandbox hardening failed"); }
  if (globalThis[name] !== undefined) throw new Error("App sandbox hardening failed");
}
`;

function documentHtml({
  script,
  body,
  policy,
}: {
  script: string;
  body: string;
  policy: string;
}): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off"></head><body>${body}<script>${script}</script></body></html>`;
}

/** Parses the accepted bundle and returns both opaque, platform-controlled frames. */
export function prepareHostedApp(html: string): string {
  if (Buffer.byteLength(html, "utf8") > APP_HTML_MAX_BYTES)
    invalid("HTML is too large");
  const document = parseHtml(html);
  let entry: string | undefined;
  let nodes = 0;
  function visit(node: Node, depth: number): void {
    if (++nodes > 5000 || depth > 64) invalid("HTML is too complex");
    if ("tagName" in node) {
      const element = node as Element;
      if (element.namespaceURI !== HTML_NAMESPACE || !tags.has(element.tagName))
        invalid(`element ${element.tagName} is not supported`);
      if (element.tagName === "script") {
        if (entry !== undefined) invalid("use exactly one bundled script");
        if (
          element.attrs.some(
            (attr) =>
              attr.name !== "type" ||
              !["text/javascript", "application/javascript"].includes(
                attr.value,
              ),
          )
        )
          invalid("scripts must be inline classic JavaScript");
        entry = element.childNodes
          .map((child) => ("value" in child ? child.value : ""))
          .join("");
      } else if (element.tagName === "meta") {
        if (
          element.attrs.some(
            (attr) => !["charset", "name", "content"].includes(attr.name),
          ) ||
          element.attrs.some(
            (attr) => attr.name === "name" && attr.value !== "viewport",
          )
        )
          invalid("only charset and viewport metadata are supported");
      } else {
        for (const attr of element.attrs) {
          if (attr.namespace || attr.prefix)
            invalid("namespaced attributes are not supported");
          if (
            element.tagName === "img" &&
            attr.name === "src" &&
            /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z\d+/=\s]+$/i.test(
              attr.value,
            )
          )
            continue;
          if (
            !attributes.has(attr.name) &&
            !/^(?:aria|data)-[a-z\d_-]+$/.test(attr.name)
          )
            invalid(`attribute ${attr.name} is not supported`);
        }
      }
    }
    if ("childNodes" in node) {
      for (const child of node.childNodes) visit(child, depth + 1);
      node.childNodes = node.childNodes.filter(
        (child) =>
          !(
            "tagName" in child &&
            ["script", "meta", "title"].includes(child.tagName)
          ),
      );
    }
  }
  visit(document, 0);
  if (entry === undefined || !entry.trim())
    invalid("include one bundled script");
  assertEntryScript(entry);
  const appScript = `(()=>{${harden}\n(function(){\n${entry}\n}).call(undefined);})();`;
  const innerPolicy = `default-src 'none'; script-src ${scriptPolicy(appScript)}; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'`;
  // Only the inert content survives serialization; scripts are supplied once by the loader.
  const markup = serialize(document).replace(/^<!DOCTYPE html>/i, "");
  const inner = documentHtml({
    script: appScript,
    body: markup,
    policy: innerPolicy,
  });
  const relayScript = relayBootstrap({ mode: "hosted", value: inner });
  return documentHtml({
    script: relayScript,
    body: "",
    policy: `default-src 'none'; script-src ${scriptPolicy(relayScript)} ${scriptPolicy(appScript)}; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-src 'none'; connect-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'`,
  });
}

function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function relayBootstrap(source: {
  mode: "hosted" | "external";
  value: string;
}): string {
  return `(()=>{"use strict";
const protocol=${jsonForScript(APP_PROTOCOL)},source=${jsonForScript(source)};
const child=document.createElement("iframe");
child.setAttribute("sandbox",source.mode==="hosted"?"allow-scripts":"allow-scripts allow-same-origin allow-forms");
child.setAttribute("referrerpolicy","no-referrer");
child.setAttribute("allow","camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; display-capture 'none'; payment 'none'; usb 'none'; serial 'none'; publickey-credentials-get 'none'");
child.title="App content";child.style.cssText="border:0;width:100%;height:100%;display:block";
document.documentElement.style.cssText="height:100%;margin:0";document.body.style.cssText="height:100%;margin:0;overflow:hidden";
const guestOrigin=source.mode==="hosted"?"*":new URL(source.value).origin;
const hostOrigin=source.mode==="hosted"?"*":location.origin;
let channel=null,revoked=false,loads=0,messages=0,windowStart=Date.now();
function valid(data){try{return data&&typeof data==="object"&&!Array.isArray(data)&&data.protocol===protocol&&JSON.stringify(data).length<=65536;}catch{return false;}}
window.addEventListener("message",event=>{
 if(!valid(event.data)||revoked)return;
 if(Date.now()-windowStart>1000){windowStart=Date.now();messages=0;}if(++messages>100)return;
 if(event.source===parent&&(source.mode==="hosted"||event.origin===hostOrigin)){
  if(event.data.type==="context"&&typeof event.data.channelId==="string"){channel=event.data.channelId;child.scrolling=event.data.layout?.scrollbars===false?"no":"auto";}
  if(channel&&event.data.channelId===channel)child.contentWindow.postMessage(event.data,guestOrigin);
 }else if(event.source===child.contentWindow&&(source.mode==="hosted"||event.origin===guestOrigin)){
  if(event.data.type==="ready"){parent.postMessage({protocol,type:"ready"},hostOrigin);return;}
  if(channel&&event.data.channelId===channel&&["request","cancel"].includes(event.data.type))parent.postMessage(event.data,hostOrigin);
 }
});
child.addEventListener("load",()=>{if(++loads>1){revoked=true;channel=null;parent.postMessage({protocol,type:"navigated"},hostOrigin);}});
if(source.mode==="hosted")child.srcdoc=source.value;else child.src=source.value;
document.body.appendChild(child);
})();`;
}

export function prepareExternalRelay(url: string): {
  html: string;
  csp: string;
} {
  const origin = new URL(url).origin;
  const script = relayBootstrap({ mode: "external", value: url });
  const csp = `default-src 'none'; script-src ${scriptPolicy(script)}; style-src 'unsafe-inline'; frame-src ${origin}; connect-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`;
  return {
    html: documentHtml({
      script,
      body: "",
      policy: csp.replace("; frame-ancestors 'self'", ""),
    }),
    csp,
  };
}
