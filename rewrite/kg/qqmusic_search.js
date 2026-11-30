/*
[rewrite_local]
# QQ 音乐搜索响应：整理歌曲元数据，供本地搜索结果展示/匹配使用
^https?:\/\/u\.y\.qq\.com\/cgi-bin\/musicu\.fcg(?:\?|$) url script-response-body https://raw.githubusercontent.com/yjlsx/qx/main/rewrite/kg/qqmusic_search.js

[mitm]
hostname = u.y.qq.com
*/

(function () {
    const response = typeof $response !== "undefined" && $response ? $response : null;
    if (!response || typeof response.body !== "string") {
        $done({});
        return;
    }

    let payload;
    try {
        payload = JSON.parse(response.body);
    } catch (_) {
        $done({});
        return;
    }

    // 仅处理搜索响应；其他 QQ 音乐请求不改动。
    const req1 = payload && payload.req_1;
    const songList = req1 && req1.data && req1.data.body && req1.data.body.song && req1.data.body.song.list;
    if (!Array.isArray(songList)) {
        $done({});
        return;
    }

    payload.normalized_songs = songList.map(song => {
        const album = song.album || {};
        const singers = Array.isArray(song.singer) ? song.singer : [];
        const firstFile = song.file || {};
        return {
            id: String(song.mid || song.songmid || song.id || ""),
            name: String(song.name || song.title || ""),
            artists: singers.map(item => item && item.name).filter(Boolean).map(String),
            album: String(album.name || ""),
            album_mid: String(album.mid || ""),
            media_mid: String(firstFile.media_mid || ""),
            duration_seconds: Number(song.interval) || 0,
            source: "qqmusic",
            page_url: song.mid ? "https://y.qq.com/n/ryqq/songDetail/" + encodeURIComponent(String(song.mid)) : ""
        };
    }).filter(song => song.id || song.name);

    const headers = Object.assign({}, response.headers || {});
    Object.keys(headers).forEach(key => {
        if (["content-length", "content-encoding", "transfer-encoding"].includes(key.toLowerCase())) delete headers[key];
    });
    headers["Content-Type"] = "application/json; charset=utf-8";
    $done({ headers, body: JSON.stringify(payload) });
})();
