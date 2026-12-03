package com.opensave.video.parser

import org.json.JSONObject

object JsonHelpers {
    fun extractBalancedJsonObject(source: String, markerRegex: Regex, sanitizeUndefined: Boolean = false): JSONObject? {
        val match = markerRegex.find(source) ?: return null
        val openIdx = source.indexOf('{', match.range.last + 1)
        if (openIdx < 0) return null

        var depth = 0
        var inString = false
        var escaped = false
        var endIdx = -1

        for (i in openIdx until source.length) {
            val ch = source[i]
            if (inString) {
                when {
                    escaped -> escaped = false
                    ch == '\\' -> escaped = true
                    ch == '"' -> inString = false
                }
                continue
            }
            when (ch) {
                '"' -> inString = true
                '{' -> depth += 1
                '}' -> {
                    depth -= 1
                    if (depth == 0) {
                        endIdx = i
                        break
                    }
                }
            }
        }

        if (endIdx < 0) return null
        val slice = source.substring(openIdx, endIdx + 1)
        val jsonText = if (sanitizeUndefined) sanitizeUndefinedLiterals(slice) else slice
        return runCatching { JSONObject(jsonText) }.getOrNull()
    }

    fun sanitizeUndefinedLiterals(src: String): String {
        val sb = StringBuilder(src.length)
        var inString = false
        var escaped = false
        var i = 0
        while (i < src.length) {
            val ch = src[i]
            if (inString) {
                sb.append(ch)
                when {
                    escaped -> escaped = false
                    ch == '\\' -> escaped = true
                    ch == '"' -> inString = false
                }
                i += 1
                continue
            }
            if (ch == '"') {
                inString = true
                sb.append(ch)
                i += 1
                continue
            }
            if (src.startsWith("undefined", i)) {
                val prev = if (i > 0) src[i - 1] else ' '
                val next = if (i + 9 < src.length) src[i + 9] else ' '
                val prevOk = !prev.isLetterOrDigit() && prev != '_' && prev != '$'
                val nextOk = !next.isLetterOrDigit() && next != '_' && next != '$'
                if (prevOk && nextOk) {
                    sb.append("null")
                    i += 9
                    continue
                }
            }
            sb.append(ch)
            i += 1
        }
        return sb.toString()
    }

    fun formatResolution(width: Int, height: Int, fallback: String = "默认画质"): String {
        val shortSide = minOf(width, height)
        val longSide = maxOf(width, height)
        return when {
            shortSide >= 2160 || longSide >= 3840 -> "4K 超清"
            shortSide >= 1440 || longSide >= 2560 -> "2K 超清"
            shortSide >= 1000 || longSide >= 1800 -> "1080P 原画"
            shortSide >= 700 || longSide >= 1200 -> "720P 高清"
            shortSide >= 480 || longSide >= 800 -> "540P 标清"
            shortSide > 0 -> "${shortSide}P"
            else -> fallback
        }
    }

    fun sanitizeFileName(name: String, fallback: String = "opensave_media"): String {
        val cleaned = name
            .replace(Regex("[\\r\\n\\t]+"), " ")
            .replace(Regex("[<>:\"/\\\\|?*\\u0000-\\u001f]"), "")
            .replace(Regex("\\s+"), " ")
            .trim()
            .take(64)
        return cleaned.ifEmpty { fallback }
    }
}
