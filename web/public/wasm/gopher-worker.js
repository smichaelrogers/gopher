/* eslint-disable no-undef */
// Dedicated Web Worker hosting one Gopher Go WebAssembly instance.
// Multiple instances of this worker are coordinated by gopher-client.ts for
// real multi-core browser search when Threads > 1.

importScripts("/wasm/wasm_exec.js");

let ready = false;
let readyQueue = [];

const go = new Go();

self.__gopherOnReady = () => {
  ready = true;
  self.postMessage({ type: "ready" });
  const queued = readyQueue;
  readyQueue = [];
  for (const msg of queued) {
    handleMessage(msg);
  }
};

async function boot() {
  try {
    let result;
    if (typeof WebAssembly.instantiateStreaming === "function") {
      try {
        result = await WebAssembly.instantiateStreaming(
          fetch("/wasm/gopher.wasm"),
          go.importObject
        );
      } catch {
        const resp = await fetch("/wasm/gopher.wasm");
        const bytes = await resp.arrayBuffer();
        result = await WebAssembly.instantiate(bytes, go.importObject);
      }
    } else {
      const resp = await fetch("/wasm/gopher.wasm");
      const bytes = await resp.arrayBuffer();
      result = await WebAssembly.instantiate(bytes, go.importObject);
    }
    // Note: go.run() resolves only when Go's main() exits (which never happens due to select{}).
    go.run(result.instance);
  } catch (err) {
    self.postMessage({
      type: "error",
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function handleMessage(msg) {
  const api = self.__gopher;
  if (!api) {
    self.postMessage({ type: "error", id: msg.id, error: "Gopher WASM not initialized" });
    return;
  }

  switch (msg.type) {
    case "init": {
      api.init(msg.hashMB || 16);
      self.postMessage({ type: "ack", id: msg.id });
      break;
    }
    case "reset": {
      api.reset();
      self.postMessage({ type: "ack", id: msg.id });
      break;
    }
    case "setPosition": {
      const err = api.setPosition(msg.fen || "", JSON.stringify(msg.moves || []));
      if (err) {
        self.postMessage({ type: "error", id: msg.id, error: err });
      } else {
        self.postMessage({ type: "ack", id: msg.id });
      }
      break;
    }
    case "legalMoves": {
      const moves = JSON.parse(api.legalMoves());
      self.postMessage({ type: "legalMoves", id: msg.id, moves });
      break;
    }
    case "search": {
      const reqId = msg.id;
      const err = api.setPosition(msg.fen || "", JSON.stringify(msg.moves || []));
      if (err) {
        self.postMessage({ type: "error", id: reqId, error: err });
        return;
      }
      const optsJSON = JSON.stringify({
        maxDepth: msg.maxDepth || 0,
        moveTimeMs: msg.moveTimeMs || 0,
        maxNodes: msg.maxNodes || 0,
        threads: 1,
        searchMoves: msg.searchMoves || [],
      });

      api.searchAsync(
        optsJSON,
        (depthJSON) => {
          try {
            self.postMessage({
              type: "depth",
              id: reqId,
              depthStats: JSON.parse(depthJSON),
            });
          } catch {
            // Ignore malformed progress line
          }
        },
        (resultJSON) => {
          try {
            const parsed = JSON.parse(resultJSON);
            if (parsed.error) {
              self.postMessage({ type: "error", id: reqId, error: parsed.error });
            } else {
              self.postMessage({ type: "result", id: reqId, result: parsed });
            }
          } catch (e) {
            self.postMessage({ type: "error", id: reqId, error: String(e) });
          }
        }
      );
      break;
    }
    case "stop": {
      api.stop();
      break;
    }
  }
}

self.onmessage = (ev) => {
  const msg = ev.data;
  if (!ready) {
    readyQueue.push(msg);
    return;
  }
  handleMessage(msg);
};

boot();
