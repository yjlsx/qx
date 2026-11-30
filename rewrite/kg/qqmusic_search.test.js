const fs = require('fs');
const vm = require('vm');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, 'qqmusic_search.js'), 'utf8');

function run(body) {
  let result;
  const context = {
    $request: { url: 'https://u.y.qq.com/cgi-bin/musicu.fcg' },
    $response: { headers: { 'Content-Type': 'application/json', 'Content-Length': '10' }, body: JSON.stringify(body) },
    $done: value => { result = value; },
    JSON, String, Number, Array, Object, encodeURIComponent
  };
  vm.runInNewContext(src, context, { timeout: 1000 });
  return result;
}

const wrapped = run({ req_1: { data: { body: { song: { list: [
  { mid: 'abc123', name: 'Example', interval: 198, singer: [{ name: 'Artist' }], album: { name: 'Album', mid: 'alb' }, file: { media_mid: 'media' } }
] } } } });
const json = JSON.parse(wrapped.body);
const song = json.normalized_songs[0];
if (song.id !== 'abc123' || song.artists[0] !== 'Artist' || song.duration_seconds !== 198 || song.media_mid !== 'media') throw new Error('song mapping failed');
if ('Content-Length' in wrapped.headers) throw new Error('stale content-length retained');

const passthrough = run({ req_1: { data: { code: 0 } } });
if (!passthrough || Object.keys(passthrough).length) throw new Error('non-search response should pass through');
console.log('PASS: QQ search mapping and non-search passthrough');
