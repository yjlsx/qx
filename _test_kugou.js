const fs = require('fs');
const vm = require('vm');
const SRC = fs.readFileSync('D:/GitHub/qx/rewrite/kugou.js', 'utf8');

function run(url, bodyObj, opts = {}) {
    const logs = [];
    let done = null;
    const ctx = {
        $request: { url, headers: {}, body: opts.reqBody || '' },
        $response: { status: 200, headers: {}, body: typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj) },
        $prefs: opts.prefs || { setValueForKey: () => {}, valueForKey: () => null },
        $done: (v) => { done = v; },
        console: { log: (m) => logs.push(String(m)) },
        JSON, Math, Date, Object, Array, String, Number, RegExp, Error,
    };
    ctx.console.error = (m) => logs.push('ERR ' + m);
    try {
        vm.runInNewContext(SRC, ctx, { timeout: 5000 });
    } catch (e) {
        return { error: e.message, logs, done };
    }
    return { error: null, logs, done, out: done && done.body ? JSON.parse(done.body) : null };
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
    if (cond) { pass++; console.log('PASS  ' + name); }
    else { fail++; console.log('FAIL  ' + name + (extra ? '  -> ' + extra : '')); }
}

// 1. client_bg 真实形态：data 数组 + copyright.qualities
const bgUrl = 'https://openapicdn.kugou.com/v1/audio/client_bg?appid=1000&clientver=20929&fields=base,tagmap,extra,ipmap,authors.base';
const bgBody = {
    status: 1, error_code: 0,
    data: [{
        entity_id: '312274678',
        base: { audio_name: 'x', is_publish: 0 },
        copyright: {
            all_quality_free: 0, audio_pay_type: 2, album_pay_type: 2, audio_price: 200, album_price: 200,
            qualities: { hash_128: { privilege: 0, raw_privilege: 0, sale_mode: { play: 1 } }, hash_320: { privilege: 0 } },
            trans_param: { pay_block_tpl: 0 }
        }
    }]
};
let r = run(bgUrl, bgBody);
check('client_bg 不再抛异常', !r.error, r.error);
check('client_bg 顶层 json 正常返回', r.out && r.out.status === 1);
const c1 = r.out && r.out.data[0].copyright;
check('client_bg copyright.all_quality_free=1', c1 && c1.all_quality_free === 1);
check('client_bg audio_pay_type=0', c1 && c1.audio_pay_type === 0);
check('client_bg qualities 全部 privilege=10', c1 && c1.qualities.hash_128.privilege === 10 && c1.qualities.hash_320.privilege === 10);
check('client_bg sale_mode 归零', c1 && c1.qualities.hash_128.sale_mode.play === 0);
check('client_bg classmap 注入', c1 && c1.trans_param.classmap.attr0 === 234881032);
check('client_bg base.is_publish=1', r.out && r.out.data[0].base.is_publish === 1);

// 2. client_bg 变体：没有 copyright / qualities 是数组 / trans_param 缺失
const bgBody2 = {
    status: 1,
    data: [{ base: { is_publish: 0 } }, { copyright: { qualities: [{ privilege: 0 }] } }]
};
r = run(bgUrl, bgBody2);
check('client_bg 变体不崩', !r.error, r.error);
check('client_bg 变体 qualities 数组被处理', r.out && r.out.data[1].copyright.qualities[0].privilege === 10);
check('client_bg 变体 trans_param 自动创建', r.out && r.out.data[1].copyright.trans_param && r.out.data[1].copyright.trans_param.pay_block_tpl === 1);

// 3. client_bg 包装形态 data.data
const bgBody3 = { status: 1, data: { data: [{ copyright: { audio_price: 300 } }] } };
r = run(bgUrl, bgBody3);
check('client_bg 嵌套 data.data 也被处理', r.out && r.out.data.data[0].copyright.audio_price === 0, JSON.stringify(r.out));

// 4. 非 JSON 响应原样放行
r = run(bgUrl, '\u0000\u0001binarydata');
check('非 JSON 不抛异常', !r.error, r.error);
check('非 JSON 时 $done 为空对象（原样放行）', r.done && Object.keys(r.done).length === 0);

// 5. api/v5url status=0 无 vipToken（原 ReferenceError: vipToken）
const v5body = { status: 0, error: 'x', attempts: [{ target: 'http://x/a.mp3?vipType=0&vipToken=OLDTK&IsFreePart=1&IsFreePart=1', hash: 'h1' }] };
r = run('https://kg.zzxu.de/api/v5url?hash=h1&vipToken=NEWTOKEN', v5body);
check('api/v5url 不再抛 vipToken 未定义', !r.error, r.error);
check('api/v5url 顶层 status 修正为 1', r.out && r.out.status === 1);
check('api/v5url target 参数注入', r.out && /vipType=6/.test(r.out.data.url[0]) && /vipToken=NEWTOKEN/.test(r.out.data.url[0]), r.out && r.out.data && r.out.data.url[0]);

// 6. vipinfoV2 缺 tone_info / error 不崩
const v2body = { status: 1, data: { vip_list: [], m_list: [], h_list: [] } };
r = run('https://gateway.kugou.com/mobile/vipinfoV2', v2body);
check('vipinfoV2 缺 tone_info/error 不崩', !r.error, r.error);
check('vipinfoV2 tone_info 被补齐', r.out && r.out.data.tone_info && r.out.data.tone_info.user_right_list.length === 3, JSON.stringify(r.out && r.out.data && r.out.data.tone_info));
check('vipinfoV2 error 被补齐', r.out && r.out.error && r.out.error.is_vip === 1);

// 7. 缺 data 的基础接口不崩
r = run('https://gateway.kugou.com/v5/login_by_token', { status: 1 });
check('login_by_token 无 data 不崩', !r.error, r.error);
r = run('https://gateway.kugou.com/user/vipinfo', { status: 1 });
check('user/vipinfo 无 data 不崩', !r.error, r.error);
r = run('https://gateway.kugou.com/v2/get_login_extend_info', { status: 1, data: {} });
check('get_login_extend_info 无 vipinfo 不崩', !r.error, r.error);

// 8. 原有接口回归：lite 权限链路仍然生效
const liteBody = { status: 0, data: [{ hash: 'h', privilege: 0, trans_param: {} }] };
r = run('https://gateway.kugou.com/v1/get_res_privilege/lite', liteBody, { reqBody: '{"resource":[{"hash":"h"}],"quality":8}' });
check('lite 分支回归：status=1', r.out && r.out.status === 1);
check('lite 分支回归：privilege=10', r.out && r.out.data[0].privilege === 10);
check('lite 分支回归：download_privilege=8', r.out && r.out.data[0].trans_param.download_privilege === 8);

// 9. gdstudio 分支回归（obj 整体重构后仍能返回）
r = run('https://music-api.gdstudio.xyz/api.php?kg_otter=1&kg_source=qq&kg_hash=abc&kg_name=n&kg_artist=a', { url: 'http://real/audio.mp3' });
check('gdstudio 分支回归：url 重建', r.out && r.out.data.url[0] === 'http://real/audio.mp3', JSON.stringify(r.out));
check('gdstudio 分支回归：hash 注入', r.out && r.out.data.hash === 'abc');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);


