package com.opensave.video.parser

import com.opensave.video.model.ExtractorException
import com.opensave.video.model.MediaFormat
import com.opensave.video.model.ParsedMediaItem
import com.opensave.video.model.SlideImage
import com.opensave.video.storage.CookiePrefs
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class MediaParsers(private val cookiePrefs: CookiePrefs) {

    companion object {
        const val MOBILE_UA =
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1"
        const val DESKTOP_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    }

    val httpClient: OkHttpClient = OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build()

    @Volatile
    private var cachedTtwid: String = ""

    @Volatile
    private var ttwidFetchedAt: Long = 0L

    fun parseInput(rawInput: String): List<ParsedMediaItem> {
        val url = UrlExtractor.extract(rawInput)
            ?: throw ExtractorException(
                "未在输入内容中识别到有效链接",
                "请直接粘贴包含链接的抖音、小红书分享文案，或微信公众号文章网址。"
            )

        val host = runCatching { URI(url).host.orEmpty().lowercase() }.getOrDefault("")
        return when {
            host.endsWith("douyin.com") || host.endsWith("iesdouyin.com") -> parseDouyin(url)
            host.endsWith("xiaohongshu.com") || host.endsWith("xhslink.com") || host.endsWith("xhslink.cn") -> parseXiaohongshu(url)
            host == "mp.weixin.qq.com" -> parseWechatMp(url)
            host.endsWith("channels.weixin.qq.com") || host.endsWith("finder.video.qq.com") ->
                throw ExtractorException(
                    "微信视频号暂不支持纯链接解析",
                    "微信视频号不提供公开网页直链且媒体流受客户端加密保护。当前支持抖音、小红书及微信公众号文章视频（mp.weixin.qq.com）。"
                )
            else -> throw ExtractorException(
                "暂不支持该网站链接",
                "当前版本支持：抖音（无水印视频/图集/原声）、小红书（视频/图集/实况图）与微信公众号文章视频。"
            )
        }
    }

    // ==================== DOUYIN ====================

    private fun getGuestTtwid(): String {
        val now = System.currentTimeMillis()
        if (cachedTtwid.isNotBlank() && now - ttwidFetchedAt < 30 * 60 * 1000L) {
            return cachedTtwid
        }
        val payload = """{"region":"cn","aid":1768,"needFid":false,"service":"www.ixigua.com","migrate_info":{"ticket":"","source":"android"},"cbUrlProtocol":"https","union":true}"""
        val req = Request.Builder()
            .url("https://ttwid.bytedance.com/ttwid/union/register/")
            .header("User-Agent", DESKTOP_UA)
            .post(payload.toRequestBody("application/json".toMediaType()))
            .build()
        return runCatching {
            httpClient.newCall(req).execute().use { resp ->
                val cookies = resp.headers("Set-Cookie")
                val token = cookies.firstNotNullOfOrNull { line ->
                    Regex("ttwid=([^;]+)").find(line)?.groupValues?.getOrNull(1)
                }.orEmpty()
                if (token.isNotBlank()) {
                    cachedTtwid = token
                    ttwidFetchedAt = now
                }
                token
            }
        }.getOrDefault("")
    }

    private fun parseDouyin(url: String): List<ParsedMediaItem> {
        val (resolvedUrl, initialHtml) = fetchText(url, mapOf("User-Agent" to MOBILE_UA, "Accept-Language" to "zh-CN,zh;q=0.9"))
        val awemeId = extractDouyinId(resolvedUrl) ?: extractDouyinId(url)

        parseDouyinHtml(initialHtml, awemeId, resolvedUrl)?.let { return listOf(it) }

        if (awemeId.isNullOrBlank()) {
            throw ExtractorException("未能从该抖音链接中识别作品 ID", "请复制单个抖音视频或图文的分享链接。")
        }

        val isNote = resolvedUrl.contains("/note/") || resolvedUrl.contains("/slides/")
        val primarySeg = if (isNote) "note" else "video"
        val altSeg = if (isNote) "video" else "note"
        val targets = listOf(
            "https://www.iesdouyin.com/share/$primarySeg/$awemeId/",
            "https://www.iesdouyin.com/share/$altSeg/$awemeId/",
            "https://www.douyin.com/share/$primarySeg/$awemeId/",
        )

        val ttwid = getGuestTtwid()
        val userCookie = cookiePrefs.getCookie("douyin")
        val cookieAttempts = buildList {
            if (ttwid.isNotBlank()) add("ttwid=$ttwid")
            if (userCookie.isNotBlank()) add(userCookie)
            add("")
        }

        for (cookie in cookieAttempts) {
            for (target in targets) {
                val headers = buildMap {
                    put("User-Agent", MOBILE_UA)
                    put("Accept-Language", "zh-CN,zh;q=0.9")
                    if (cookie.isNotBlank()) put("Cookie", cookie)
                }
                val (_, html) = runCatching { fetchText(target, headers) }.getOrDefault("" to "")
                parseDouyinHtml(html, awemeId, resolvedUrl)?.let { return listOf(it) }
            }
        }

        throw ExtractorException(
            "抖音页面未能解析出视频源",
            "可能触发了平台临时风控或作品设为私密。可点击右上角「Cookie」导入抖音 Cookie 后重试。",
            suggestCookie = true
        )
    }

    private fun extractDouyinId(url: String): String? {
        val patterns = listOf(
            Regex("/(?:video|note|slides)/(\\d{10,25})"),
            Regex("/share/(?:video|note|slides)/(\\d{10,25})"),
            Regex("[?&]modal_id=(\\d{10,25})"),
            Regex("[?&]item_ids=(\\d{10,25})"),
        )
        return patterns.firstNotNullOfOrNull { it.find(url)?.groupValues?.getOrNull(1) }
    }

    private fun parseDouyinHtml(html: String, awemeIdHint: String?, sourceUrl: String): ParsedMediaItem? {
        if (html.isBlank()) return null
        val router = JsonHelpers.extractBalancedJsonObject(html, Regex("window\\._ROUTER_DATA\\s*=\\s*")) ?: return null
        val loaderData = router.optJSONObject("loaderData") ?: return null

        var item: JSONObject? = null
        val keys = loaderData.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val obj = loaderData.optJSONObject(k) ?: continue
            val list = obj.optJSONObject("videoInfoRes")?.optJSONArray("item_list")
                ?: obj.optJSONObject("noteInfoRes")?.optJSONArray("item_list")
                ?: obj.optJSONArray("item_list")
            if (list != null && list.length() > 0) {
                item = list.optJSONObject(0)
                if (item != null) break
            }
        }
        if (item == null) return null

        val id = item.optString("aweme_id").ifBlank { awemeIdHint ?: "douyin" }
        val title = item.optString("desc").ifBlank { "抖音作品_$id" }.trim()
        val author = item.optJSONObject("author")?.optString("nickname").orEmpty().ifBlank { "抖音作者" }
        val videoObj = item.optJSONObject("video")
        val rawImages = item.optJSONArray("images")
        val isSlides = rawImages != null && rawImages.length() > 0

        val formats = mutableListOf<MediaFormat>()
        val seen = HashSet<String>()

        if (!isSlides && videoObj != null) {
            val bitRates = videoObj.optJSONArray("bit_rate")
            if (bitRates != null && bitRates.length() > 0) {
                val entries = (0 until bitRates.length()).mapNotNull { bitRates.optJSONObject(it) }
                    .sortedByDescending { it.optJSONObject("play_addr")?.optInt("height") ?: 0 }
                entries.forEachIndexed { idx, entry ->
                    val addr = entry.optJSONObject("play_addr") ?: return@forEachIndexed
                    val rawUrl = firstHttpUrl(addr.optJSONArray("url_list")) ?: return@forEachIndexed
                    val clean = toNoWatermarkDouyin(rawUrl)
                    if (seen.add(clean)) {
                        val w = addr.optInt("width", videoObj.optInt("width", 0))
                        val h = addr.optInt("height", videoObj.optInt("height", 0))
                        val quality = JsonHelpers.formatResolution(w, h, "画质 ${idx + 1}")
                        formats.add(
                            MediaFormat(
                                id = "dy-v-$idx",
                                kind = "video",
                                label = "$quality 无水印 MP4",
                                quality = quality,
                                badge = if (entry.optInt("is_h265") == 1) "H.265" else "H.264",
                                ext = "mp4",
                                url = clean,
                                sizeBytes = addr.optLong("data_size", 0L),
                            )
                        )
                    }
                }
            }

            val defaultAddr = videoObj.optJSONObject("play_addr") ?: videoObj.optJSONObject("play_addr_h264")
            val defaultRaw = firstHttpUrl(defaultAddr?.optJSONArray("url_list"))
            if (defaultRaw != null) {
                val clean = toNoWatermarkDouyin(defaultRaw)
                if (formats.isEmpty() && Regex("([?&])ratio=\\d+p\\b", RegexOption.IGNORE_CASE).containsMatchIn(clean)) {
                    val tiers = listOf(
                        Triple("1080p", "1080P 原画", "最高清"),
                        Triple("720p", "720P 高清", "均衡"),
                        Triple("540p", "540P 标清", "省流量"),
                    )
                    for ((ratio, q, badge) in tiers) {
                        val u = clean.replace(Regex("([?&])ratio=\\d+p\\b", RegexOption.IGNORE_CASE), "\$1ratio=$ratio")
                        if (seen.add(u)) {
                            formats.add(MediaFormat("dy-r-$ratio", "video", "$q 无水印 MP4", q, badge, "mp4", u))
                        }
                    }
                } else if (seen.add(clean)) {
                    formats.add(0, MediaFormat("dy-default", "video", "原画 无水印 MP4", "原画", "推荐", "mp4", clean))
                }
            }
        }

        // Direct BGM audio track
        val musicObj = item.optJSONObject("music")
        val musicUrl = firstHttpUrl(musicObj?.optJSONObject("play_url")?.optJSONArray("url_list"))
        if (musicUrl != null && seen.add(musicUrl)) {
            val ext = if (musicUrl.contains(".m4a", ignoreCase = true)) "m4a" else "mp3"
            val mTitle = musicObj?.optString("title").orEmpty()
            formats.add(
                MediaFormat(
                    id = "dy-bgm",
                    kind = "audio",
                    label = if (mTitle.isNotBlank()) "原声音乐：$mTitle" else "提取原声 / 背景音乐",
                    quality = "音频直链",
                    badge = ext.uppercase(),
                    ext = ext,
                    url = musicUrl,
                )
            )
        }

        val images = mutableListOf<SlideImage>()
        if (rawImages != null) {
            for (i in 0 until rawImages.length()) {
                val img = rawImages.optJSONObject(i) ?: continue
                val urlList = img.optJSONArray("url_list") ?: continue
                val u = pickBestImageUrl(urlList) ?: continue
                val ext = when {
                    u.contains(".png", true) -> "png"
                    u.contains(".webp", true) -> "webp"
                    else -> "jpg"
                }
                images.add(SlideImage(images.size, u, ext))
            }
        }

        if (formats.isEmpty() && images.isEmpty()) return null

        return ParsedMediaItem(
            platform = "douyin",
            platformLabel = "抖音",
            mediaType = if (isSlides) "images" else "video",
            id = id,
            title = title,
            authorName = author,
            sourceUrl = sourceUrl,
            requestHeaders = mapOf("User-Agent" to MOBILE_UA, "Referer" to "https://www.douyin.com/"),
            formats = formats,
            images = images,
        )
    }

    private fun toNoWatermarkDouyin(raw: String): String = raw
        .replace("/playwm/", "/play/")
        .replace(Regex("([?&])watermark=1(&|\$)"), "\$1watermark=0\$2")

    // ==================== XIAOHONGSHU ====================

    private fun parseXiaohongshu(url: String): List<ParsedMediaItem> {
        val userCookie = cookiePrefs.getCookie("xiaohongshu")
        val desktopHeaders = buildMap {
            put("User-Agent", DESKTOP_UA)
            put("Accept-Language", "zh-CN,zh;q=0.9")
            put("Referer", "https://www.xiaohongshu.com/")
            if (userCookie.isNotBlank()) put("Cookie", userCookie)
        }
        val mobileHeaders = buildMap {
            put("User-Agent", MOBILE_UA)
            put("Accept-Language", "zh-CN,zh;q=0.9")
            put("Referer", "https://www.xiaohongshu.com/")
            if (userCookie.isNotBlank()) put("Cookie", userCookie)
        }

        // Mobile UA first: Desktop UA hits Xiaohongshu's /login redirect wall,
        // while Mobile UA loads discovery/item SSR __INITIAL_STATE__ without login.
        val (rawResolvedUrl, initialHtml) = fetchText(url, mobileHeaders)
        val resolvedUrl = recoverXhsRedirectPath(rawResolvedUrl)
        val noteId = extractXhsNoteId(resolvedUrl) ?: extractXhsNoteId(url)

        parseXhsHtml(initialHtml, noteId, resolvedUrl, mobileHeaders)?.let { return listOf(it) }

        val query = runCatching { URI(resolvedUrl).rawQuery }.getOrNull()
        val qs = if (!query.isNullOrBlank()) "?$query" else ""
        val candidates = buildList {
            add(resolvedUrl)
            if (!noteId.isNullOrBlank()) {
                add("https://www.xiaohongshu.com/discovery/item/$noteId$qs")
                add("https://www.xiaohongshu.com/explore/$noteId$qs")
            }
        }.distinct()

        for (headers in listOf(mobileHeaders, desktopHeaders)) {
            for (target in candidates) {
                val (finalU, html) = runCatching { fetchText(target, headers) }.getOrDefault("" to "")
                parseXhsHtml(html, noteId, finalU.ifBlank { resolvedUrl }, headers)?.let { return listOf(it) }
            }
        }

        throw ExtractorException(
            "未能从小红书页面解析出视频或图集",
            "请复制 App 完整分享短链（含 xhslink.com），或在右上角「Cookie」导入小红书浏览器 Cookie 后重试。",
            suggestCookie = true
        )
    }

    private fun recoverXhsRedirectPath(url: String): String {
        if (!url.contains("/login")) return url
        val m = Regex("[?&]redirectPath=([^&]+)").find(url)?.groupValues?.getOrNull(1) ?: return url
        return runCatching {
            java.net.URLDecoder.decode(m, "UTF-8").replace(Regex("^http://", RegexOption.IGNORE_CASE), "https://")
        }.getOrDefault(url)
    }

    private fun extractXhsNoteId(url: String): String? {
        val patterns = listOf(
            Regex("/explore/([0-9a-fA-F]{16,32})"),
            Regex("/discovery/item/([0-9a-fA-F]{16,32})"),
            Regex("/user/profile/[^/]+/([0-9a-fA-F]{16,32})"),
        )
        return patterns.firstNotNullOfOrNull { it.find(url)?.groupValues?.getOrNull(1) }
    }

    private fun parseXhsHtml(html: String, noteIdHint: String?, sourceUrl: String, reqHeaders: Map<String, String>): ParsedMediaItem? {
        if (html.isBlank()) return null
        val state = JsonHelpers.extractBalancedJsonObject(
            html,
            Regex("window\\.__INITIAL_STATE__\\s*=\\s*"),
            sanitizeUndefined = true
        ) ?: return null

        var note: JSONObject? = null
        val detailMap = state.optJSONObject("note")?.optJSONObject("noteDetailMap")
        if (detailMap != null) {
            if (!noteIdHint.isNullOrBlank()) {
                note = detailMap.optJSONObject(noteIdHint)?.optJSONObject("note")
            }
            if (note == null) {
                val keys = detailMap.keys()
                while (keys.hasNext()) {
                    val candidate = detailMap.optJSONObject(keys.next())?.optJSONObject("note")
                    if (candidate != null && (candidate.has("video") || candidate.has("imageList"))) {
                        note = candidate
                        break
                    }
                }
            }
        }
        if (note == null) {
            note = state.optJSONObject("noteData")?.optJSONObject("data")?.optJSONObject("noteData")
        }
        if (note == null) return null

        val id = note.optString("noteId").ifBlank { noteIdHint ?: "xhs" }
        val title = note.optString("title").trim().ifBlank {
            note.optString("desc").trim().lineSequence().firstOrNull().orEmpty().ifBlank { "小红书笔记_$id" }
        }
        val user = note.optJSONObject("user")
        val author = user?.optString("nickname").orEmpty().ifBlank { user?.optString("nickName").orEmpty() }.ifBlank { "小红书作者" }

        val videoObj = note.optJSONObject("video")
        val isVideo = note.optString("type") == "video" ||
            videoObj?.optJSONObject("consumer")?.optString("originVideoKey").orEmpty().isNotBlank() ||
            videoObj?.optJSONObject("media")?.optJSONObject("stream") != null

        val formats = mutableListOf<MediaFormat>()
        val seen = HashSet<String>()

        if (isVideo && videoObj != null) {
            val originKey = videoObj.optJSONObject("consumer")?.optString("originVideoKey").orEmpty().trimStart('/')
            if (originKey.isNotBlank()) {
                val originUrl = "https://sns-video-bd.xhscdn.com/$originKey"
                if (seen.add(originUrl)) {
                    formats.add(MediaFormat("xhs-origin", "video", "原画无水印 MP4", "原画", "原画直出", "mp4", originUrl))
                }
            }
            val streamObj = videoObj.optJSONObject("media")?.optJSONObject("stream")
            for ((codecKey, codecLabel) in listOf("h264" to "H.264", "h265" to "H.265")) {
                val arr = streamObj?.optJSONArray(codecKey) ?: continue
                for (i in 0 until arr.length()) {
                    val s = arr.optJSONObject(i) ?: continue
                    val u = toHttps(s.optString("masterUrl"))
                    if (u.isNotBlank() && seen.add(u)) {
                        val q = JsonHelpers.formatResolution(s.optInt("width"), s.optInt("height"), "高清")
                        formats.add(MediaFormat("xhs-$codecKey-$i", "video", "$q 无水印 MP4", q, codecLabel, "mp4", u, s.optLong("size")))
                    }
                }
            }
        }

        val images = mutableListOf<SlideImage>()
        val imageList = note.optJSONArray("imageList")
        if (imageList != null) {
            for (i in 0 until imageList.length()) {
                val img = imageList.optJSONObject(i) ?: continue
                if (!isVideo) {
                    val infoList = img.optJSONArray("infoList")
                    var picked = ""
                    if (infoList != null) {
                        for (j in 0 until infoList.length()) {
                            val entry = infoList.optJSONObject(j) ?: continue
                            if (entry.optString("imageScene") == "WB_DFT") {
                                picked = toHttps(entry.optString("url"))
                                break
                            }
                        }
                        if (picked.isBlank() && infoList.length() > 0) {
                            picked = toHttps(infoList.optJSONObject(infoList.length() - 1)?.optString("url").orEmpty())
                        }
                    }
                    if (picked.isBlank()) picked = toHttps(img.optString("urlDefault").ifBlank { img.optString("urlPre") })
                    if (picked.isNotBlank()) {
                        val ext = when {
                            picked.contains(".png", true) -> "png"
                            picked.contains(".jpg", true) || picked.contains(".jpeg", true) -> "jpg"
                            else -> "webp"
                        }
                        images.add(SlideImage(images.size, picked, ext))
                    }
                }
                if (img.optBoolean("livePhoto", false)) {
                    val liveStream = img.optJSONObject("stream")?.optJSONArray("h264")?.optJSONObject(0)
                        ?: img.optJSONObject("stream")?.optJSONArray("h265")?.optJSONObject(0)
                    val liveUrl = toHttps(liveStream?.optString("masterUrl").orEmpty())
                    if (liveUrl.isNotBlank() && seen.add(liveUrl)) {
                        formats.add(MediaFormat("xhs-live-$i", "video", "实况图 #${i + 1} 动态视频", "Live Photo", "Live", "mp4", liveUrl))
                    }
                }
            }
        }

        if (formats.isEmpty() && images.isEmpty()) return null

        return ParsedMediaItem(
            platform = "xiaohongshu",
            platformLabel = "小红书",
            mediaType = if (!isVideo && images.isNotEmpty()) "images" else "video",
            id = id,
            title = title,
            authorName = author,
            sourceUrl = sourceUrl,
            requestHeaders = reqHeaders,
            formats = formats,
            images = images,
        )
    }

    // ==================== WECHAT OFFICIAL ACCOUNT ====================

    private fun parseWechatMp(url: String): List<ParsedMediaItem> {
        val userCookie = cookiePrefs.getCookie("wechat")
        val headers = buildMap {
            put("User-Agent", DESKTOP_UA)
            put("Accept-Language", "zh-CN,zh;q=0.9")
            put("Referer", "https://mp.weixin.qq.com/")
            if (userCookie.isNotBlank()) put("Cookie", userCookie)
        }
        val (finalUrl, html) = fetchText(url, headers)
        if (html.contains("环境异常") || html.contains("完成验证后即可继续访问")) {
            throw ExtractorException("微信公众号触发了临时验证", "请稍后重试，或在右上角「Cookie」导入微信 Cookie。", suggestCookie = true)
        }

        val articleTitle = decodeWechat(
            Regex("var\\s+msg_title\\s*=\\s*['\"]([^'\"]+)['\"]").find(html)?.groupValues?.getOrNull(1)
                ?: Regex("<meta\\s+property=[\"']og:title[\"']\\s+content=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE).find(html)?.groupValues?.getOrNull(1)
                ?: "微信公众号视频"
        )
        val author = decodeWechat(
            Regex("var\\s+nickname\\s*=\\s*(?:htmlDecode\\()?[\"']([^\"']+)[\"']").find(html)?.groupValues?.getOrNull(1)
                ?: "微信公众号"
        )
        val biz = Regex("var\\s+biz\\s*=\\s*[\"']([^\"']+)[\"']").find(html)?.groupValues?.getOrNull(1)
            ?: Regex("__biz=([A-Za-z0-9=_-]+)").find(html)?.groupValues?.getOrNull(1).orEmpty()
        val mid = Regex("var\\s+mid\\s*=\\s*[\"'](\\d+)[\"']").find(html)?.groupValues?.getOrNull(1)
            ?: Regex("[?&]mid=(\\d+)").find(html)?.groupValues?.getOrNull(1).orEmpty()

        val items = mutableListOf<ParsedMediaItem>()
        val seenVids = HashSet<String>()

        val blockRegex = Regex("video_id\\s*:\\s*['\"](wxv_[0-9A-Za-z_]+)['\"][\\s\\S]{0,6000}?mp_video_trans_info\\s*:\\s*\\[([\\s\\S]*?)]")
        for (m in blockRegex.findAll(html)) {
            val vid = m.groupValues[1]
            if (!seenVids.add(vid)) continue
            val formats = parseWechatTransInfo(m.groupValues[2], vid)
            if (formats.isNotEmpty()) {
                items.add(ParsedMediaItem("wechat_mp", "微信公众号", "video", vid, articleTitle, author, finalUrl, headers, formats, emptyList()))
            }
        }

        // Fallback API lookup for wxv_ IDs not directly embedded
        val allVids = Regex("\\b(wxv_\\d{12,25})\\b").findAll(html).map { it.groupValues[1] }.distinct().toList()
        for (vid in allVids.filterNot { it in seenVids }.take(5)) {
            val apiUrl = "https://mp.weixin.qq.com/mp/videoplayer?action=get_mp_video_play_url&preview=0" +
                "&__biz=${URLEncoder.encode(biz, "UTF-8")}&mid=${URLEncoder.encode(mid, "UTF-8")}&idx=1&vid=$vid&f=json"
            val (_, jsonText) = runCatching { fetchText(apiUrl, headers) }.getOrDefault("" to "")
            val json = runCatching { JSONObject(jsonText) }.getOrNull() ?: continue
            val urlInfo = json.optJSONArray("url_info") ?: continue
            val formats = mutableListOf<MediaFormat>()
            for (i in 0 until urlInfo.length()) {
                val entry = urlInfo.optJSONObject(i) ?: continue
                val cleanUrl = decodeWechat(entry.optString("url"))
                if (cleanUrl.startsWith("http")) {
                    val q = entry.optString("video_quality_wording").ifBlank {
                        JsonHelpers.formatResolution(entry.optInt("width"), entry.optInt("height"), "MP4")
                    }
                    formats.add(MediaFormat("wx-$vid-$i", "video", "$q MP4", q, "MP4", "mp4", cleanUrl, entry.optLong("filesize")))
                }
            }
            if (formats.isNotEmpty()) {
                items.add(ParsedMediaItem("wechat_mp", "微信公众号", "video", vid, articleTitle, author, finalUrl, headers, formats, emptyList()))
            }
        }

        if (items.isEmpty()) {
            throw ExtractorException(
                "该微信公众号文章未检测到原生视频",
                "仅支持公众号文章内嵌原生视频（wxv_）。文章内引用的「微信视频号」卡片因客户端加密暂不支持纯链接解析。"
            )
        }

        return items.mapIndexed { idx, it ->
            if (items.size > 1) it.copy(title = "${it.title}（视频 ${idx + 1}）") else it
        }
    }

    private fun parseWechatTransInfo(body: String, vid: String): List<MediaFormat> {
        val formats = mutableListOf<MediaFormat>()
        val seen = HashSet<String>()
        for (objMatch in Regex("\\{([^{}]*)}").findAll(body)) {
            val seg = objMatch.groupValues[1]
            val rawUrl = Regex("url\\s*:\\s*['\"]([^'\"]+)['\"]").find(seg)?.groupValues?.getOrNull(1) ?: continue
            val clean = decodeWechat(rawUrl)
            if (!clean.startsWith("http") || !seen.add(clean)) continue
            val w = Regex("width\\s*:\\s*['\"]?(\\d+)").find(seg)?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 0
            val h = Regex("height\\s*:\\s*['\"]?(\\d+)").find(seg)?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 0
            val size = Regex("filesize\\s*:\\s*['\"]?(\\d+)").find(seg)?.groupValues?.getOrNull(1)?.toLongOrNull() ?: 0L
            val fid = Regex("format_id\\s*:\\s*['\"]?(\\d+)").find(seg)?.groupValues?.getOrNull(1) ?: "${formats.size}"
            val q = JsonHelpers.formatResolution(w, h, "清晰度 #$fid")
            formats.add(MediaFormat("wx-$vid-$fid", "video", "$q MP4", q, "档位 $fid", "mp4", clean, size))
        }
        return formats.sortedByDescending { it.sizeBytes }
    }

    private fun decodeWechat(raw: String): String = raw
        .replace("\\x26amp;", "&", ignoreCase = true)
        .replace("\\x26", "&", ignoreCase = true)
        .replace("\\u0026", "&", ignoreCase = true)
        .replace("&amp;", "&", ignoreCase = true)
        .replace("\\/", "/")
        .trim()

    // ==================== HELPERS ====================

    private fun fetchText(url: String, headers: Map<String, String>): Pair<String, String> {
        val reqBuilder = Request.Builder().url(url)
        headers.forEach { (k, v) -> reqBuilder.header(k, v) }
        httpClient.newCall(reqBuilder.build()).execute().use { resp ->
            val finalUrl = resp.request.url.toString()
            val text = resp.body?.string().orEmpty()
            return finalUrl to text
        }
    }

    private fun firstHttpUrl(arr: JSONArray?): String? {
        if (arr == null) return null
        for (i in 0 until arr.length()) {
            val u = arr.optString(i)
            if (u.startsWith("http://") || u.startsWith("https://")) return u
        }
        return null
    }

    private fun pickBestImageUrl(arr: JSONArray): String? {
        val urls = (0 until arr.length()).map { arr.optString(it) }.filter { it.startsWith("http") }
        return urls.firstOrNull { it.contains(".jpg", true) || it.contains(".jpeg", true) || it.contains(".png", true) }
            ?: urls.firstOrNull { !it.contains(".heic", true) }
            ?: urls.firstOrNull()
    }

    private fun toHttps(raw: String): String {
        val trimmed = raw.trim()
        return when {
            trimmed.startsWith("//") -> "https:$trimmed"
            trimmed.startsWith("http://", true) -> "https://" + trimmed.substring(7)
            else -> trimmed
        }
    }
}
