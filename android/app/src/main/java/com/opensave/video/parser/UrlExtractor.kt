package com.opensave.video.parser

object UrlExtractor {
    private val urlRegex = Regex("https?://[^\\s<>\"'`\\u4e00-\\u9fa5\\u3000-\\u303f\\uff00-\\uffef]+", RegexOption.IGNORE_CASE)
    private val bareRegex = Regex(
        "\\b((?:v\\.douyin\\.com|(?:www\\.|m\\.)?(?:douyin|iesdouyin)\\.com|xhslink\\.(?:com|cn)|(?:www\\.)?xiaohongshu\\.com|mp\\.weixin\\.qq\\.com|channels\\.weixin\\.qq\\.com)/[^\\s<>\"'`\\u4e00-\\u9fa5]+)",
        RegexOption.IGNORE_CASE
    )
    private val trailingPunctuation = Regex("[.,;:!?)}\\]>'\"，。！？；：、】）》」』]+$")
    private val preferredHost = Regex("(douyin\\.com|iesdouyin\\.com|xiaohongshu\\.com|xhslink\\.(?:com|cn)|mp\\.weixin\\.qq\\.com|channels\\.weixin\\.qq\\.com|finder\\.video\\.qq\\.com)", RegexOption.IGNORE_CASE)

    fun extract(rawInput: String): String? {
        val trimmed = rawInput.trim()
        if (trimmed.isEmpty()) return null

        val matches = urlRegex.findAll(trimmed)
            .map { it.value.replace(trailingPunctuation, "") }
            .filter { it.startsWith("http://", true) || it.startsWith("https://", true) }
            .toList()

        if (matches.isNotEmpty()) {
            return matches.firstOrNull { preferredHost.containsMatchIn(it) } ?: matches.first()
        }

        val bare = bareRegex.find(trimmed)?.groupValues?.getOrNull(1)
        if (!bare.isNullOrBlank()) {
            return "https://" + bare.replace(trailingPunctuation, "")
        }

        return null
    }
}
