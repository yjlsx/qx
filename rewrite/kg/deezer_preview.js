/*
[rewrite_local]
# Deezer 官方 API：歌曲搜索 / 单曲详情，整理官方返回的试听预览链接
^https?:\/\/api\.deezer\.com\/(?:search(?:\/track)?|track\/\d+)(?:\?|$) url script-response-body https://raw.githubusercontent.com/yjlsx/qx/main/rewrite/kg/deezer_preview.js

[mitm]
hostname = api.deezer.com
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
    } catch (e) {
        // 非 JSON 内容按原响应放行。
        $done({});
        return;
    }

    const query = (String($request && $request.url || "").match(/[?&]q=([^&]*)/) || [])[1] || "";
    let items = [];
    if (Array.isArray(payload.data)) {
        items = payload.data;
    } else if (payload && payload.id != null && payload.preview) {
        items = [payload];
    }

    const previews = items.filter(item => item && item.preview).map(item => ({
        id: String(item.id || ""),
        title: String(item.title || item.title_short || ""),
        artists: item.artist && item.artist.name ? [String(item.artist.name)] :
            Array.isArray(item.contributors) ? item.contributors.map(a => a && a.name).filter(Boolean).map(String) : [],
        album: String(item.album && item.album.title || ""),
        duration_seconds: Number(item.duration) || 0,
        preview_url: String(item.preview),
        source: "deezer_official_preview"
    }));

    payload.preview_results = previews;
    payload.preview_query = decodeURIComponent(query.replace(/\+/g, "%20"));

    const headers = Object.assign({}, response.headers || {});
    Object.keys(headers).forEach(key => {
        if (["content-length", "content-encoding", "transfer-encoding"].includes(key.toLowerCase())) delete headers[key];
    });
    headers["Content-Type"] = "application/json; charset=utf-8";
    $done({ headers: headers, body: JSON.stringify(payload) });
})();
