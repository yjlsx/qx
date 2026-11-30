const fs = require('fs');
const vm = require('vm');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, 'deezer_preview.js'), 'utf8');

function run(url, responseBody) {
  let result;
  const ctx = {
    $request: { url },
    $response: { headers: { 'Content-Type': 'application/json', 'Content-Length': '100' }, body: responseBody },
    $done: value => { result = value; },
    JSON, String, Number, Array, Object, decodeURIComponent
  };
  vm.runInNewContext(src, ctx, { timeout: 1000 });
  return result;
}

const search = run('https://api.deezer.com/search?q=Eminem', JSON.stringify({
  data: [{ id: 916424, title: 'Without Me', duration: 290, preview: 'https://cdn.example/preview.mp3', artist: { name: 'Eminem' }, album: { title: 'The Eminem Show' } }], total: 1
}));
const searchJson = JSON.parse(search.body);
if (searchJson.preview_results.length !== 1 || searchJson.preview_results[0].artists[0] !== 'Eminem') throw new Error('search mapping failed');
if ('Content-Length' in search.headers) throw new Error('stale content-length retained');

const detail = run('https://api.deezer.com/track/916424', JSON.stringify({
  id: 916424, title: 'Without Me', duration: 290, preview: 'https://cdn.example/preview.mp3', contributors: [{ name: 'Eminem' }], album: { title: 'The Eminem Show' }
}));
const detailJson = JSON.parse(detail.body);
if (detailJson.preview_results[0].duration_seconds !== 290) throw new Error('detail mapping failed');

const nonJson = run('https://api.deezer.com/search?q=x', '<html>upstream error</html>');
if (!nonJson || Object.keys(nonJson).length) throw new Error('non-JSON should pass through unchanged');
console.log('PASS: search, track detail, headers, non-JSON passthrough');
