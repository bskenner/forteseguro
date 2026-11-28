// Measure BEGIN -> loading veil gone in an already-running Chromium via CDP.
// Run a fresh browser profile for cold, then repeat for cached measurements.
// node tools/e2e/startup.mjs URL DEBUG_PORT OUTPUT_PREFIX [BASELINE_BUNDLE] [probe]
// Optional baseline bundle overrides only the game JS, not its assets or API.
import { CDP, getJSON } from './cdp.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const [url, port, out, baselineBundle, probe] = process.argv.slice(2);
if (!url || !port || !out) throw new Error('Expected URL DEBUG_PORT OUTPUT_PREFIX');
await mkdir(dirname(out), { recursive: true });
const version = await getJSON(`http://127.0.0.1:${port}/json/version`);
const c = new CDP();
await c.connect(version.webSocketDebuggerUrl);
const gpu = await c.send('SystemInfo.getInfo');
const { targetId } = await c.send('Target.createTarget', { url: 'about:blank' });
const { sessionId: s } = await c.send('Target.attachToTarget', { targetId, flatten: true });
await c.send('Page.enable', {}, s);
await c.send('Runtime.enable', {}, s);
await c.send('Emulation.setDeviceMetricsOverride', {
  width: 1280, height: 800, deviceScaleFactor: 1, mobile: false,
}, s);
const errors = [];
const bundle = baselineBundle && (await readFile(baselineBundle)).toString('base64');
c.onEvent = async m => {
  if (m.method === 'Fetch.requestPaused') {
    await c.send('Fetch.fulfillRequest', {
      requestId: m.params.requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }], body: bundle,
    }, s);
  }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
    errors.push(m.params.args.map(a => a.value ?? a.description));
};
if (bundle) await c.send('Fetch.enable', {
  patterns: [{ urlPattern: '*/assets/index-*.js', requestStage: 'Request' }],
}, s);
const ev = async expression => {
  const r = await c.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s);
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
};
const wait = async expr => {
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    if (await ev(expr)) return;
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`Timed out: ${expr}; ${await ev('document.body.innerText.slice(-1000)')}`);
};
await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `
  let seed = 12345;
  Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  window.__startup = { stages: [], textures: [], renders: [], compile: [] };
  let game;
  Object.defineProperty(window, '__game', { configurable: true, get: () => game, set: g => {
    game = g;
    for (const [name, key] of [['initTexture', 'textures'], ['render', 'renders'], ['compileAsync', 'compile']]) {
      const original = g.renderer[name].bind(g.renderer);
      g.renderer[name] = (...args) => {
        const start = performance.now();
        const result = original(...args);
        if (result?.then) return result.then(value => { window.__startup[key].push(performance.now() - start); return value; });
        window.__startup[key].push(performance.now() - start);
        return result;
      };
    }
  }});
  addEventListener('DOMContentLoaded', () => {
    const loading = document.getElementById('loading');
    new MutationObserver(() => {
      if (!window.__startup.begin) return;
      window.__startup.stages.push({ text: loading.textContent, ms: performance.now() - window.__startup.begin });
      if (loading.classList.contains('done') && !window.__startup.done) {
        window.__startup.done = performance.now() - window.__startup.begin;
        const check = () => {
          if (getComputedStyle(loading).opacity === '0' || getComputedStyle(loading).display === 'none') {
            window.__startup.gone = performance.now() - window.__startup.begin;
          } else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }
    }).observe(loading, { attributes: true, childList: true, subtree: true, characterData: true });
  });
` }, s);
await c.send('Page.navigate', { url }, s);
await wait(`!![...document.querySelectorAll('button')].find(b => /CHOOSE LORDS/.test(b.textContent))`);
await ev(`[...document.querySelectorAll('button')].find(b => /CHOOSE LORDS/.test(b.textContent)).click()`);
await wait(`!![...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'BEGIN')`);
await ev(`window.__startup.begin = performance.now(); [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'BEGIN').click()`);
await wait('!!window.__startup.gone');
const result = await ev(`(() => {
  const g = window.__game, gl = g.renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return { ...window.__startup, renderer: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
    programs: g.renderer.info.programs.length, memory: g.renderer.info.memory };
})()`);
const shot = await c.send('Page.captureScreenshot', { format: 'png' }, s);
await writeFile(`${out}.png`, Buffer.from(shot.data, 'base64'));
if (probe === 'probe') {
  // Exercise first-use texture uploads after reveal, not only the starting keep.
  const built = await ev(`(() => {
    const g = window.__game;
    g.state.setSpeed(0);
    for (const key of Object.keys(g.state.stock)) g.state.stock[key] = 10000;
    const results = {};
    for (const name of ['barracks', 'bakery', 'market', 'mill', 'quarry']) {
      const spot = g.findSpot(name);
      results[name] = spot ? g.build(name, spot.x, spot.z) : 'no spot';
    }
    g.redraw();
    return results;
  })()`);
  for (const [name, value] of Object.entries(built))
    if (name !== value) throw new Error(`Construction probe: ${name}: ${value}`);
  await new Promise(r => setTimeout(r, 400));
  for (let rotation = 0; rotation < 2; rotation++) {
    await ev(`window.__game.iso.rotateBy(1); window.__game.iso.settle(); window.__game.redraw()`);
    const image = await c.send('Page.captureScreenshot', { format: 'png' }, s);
    await writeFile(`${out}-town-${rotation}.png`, Buffer.from(image.data, 'base64'));
  }
  result.probe = { built, texturesAfterConstruction: await ev('window.__game.renderer.info.memory.textures') };
}
await writeFile(`${out}.json`, JSON.stringify({ url, baselineBundle, browser: version.Browser, gpu: gpu.gpu, result, errors }, null, 2));
console.log(JSON.stringify({ out, ...result, errors }, null, 2));
await c.send('Target.closeTarget', { targetId });
process.exit(errors.length ? 1 : 0);
