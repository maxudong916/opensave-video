package com.opensave.video.storage

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

class CookiePrefs(context: Context) {
    private val prefs = context.getSharedPreferences("opensave_cookies", Context.MODE_PRIVATE)

    fun saveCookie(platform: String, rawInput: String): Int {
        val normalized = normalizeCookie(rawInput)
        require(normalized.first.isNotBlank()) { "未能识别有效的 Cookie 内容" }
        prefs.edit().putString(platform, normalized.first).apply()
        return normalized.second
    }

    fun getCookie(platform: String): String = prefs.getString(platform, "") ?: ""

    fun clearCookie(platform: String) {
        prefs.edit().remove(platform).apply()
    }

    fun hasCookie(platform: String): Boolean = getCookie(platform).isNotBlank()

    private fun normalizeCookie(raw: String): Pair<String, Int> {
        val text = raw.trim()
        if (text.isEmpty()) return "" to 0

        // JSON array format
        if (text.startsWith("[")) {
            val pairs = LinkedHashMap<String, String>()
            runCatching {
                val arr = JSONArray(text)
                for (i in 0 until arr.length()) {
                    val obj: JSONObject = arr.optJSONObject(i) ?: continue
                    val name = obj.optString("name").trim()
                    val value = obj.optString("value").trim()
                    if (name.isNotEmpty()) pairs[name] = value
                }
            }
            if (pairs.isNotEmpty()) {
                return pairs.entries.joinToString("; ") { "${it.key}=${it.value}" } to pairs.size
            }
        }

        // Netscape cookies.txt format
        val netscapePairs = LinkedHashMap<String, String>()
        var isNetscape = false
        for (line in text.lines()) {
            val trimmed = line.trim()
            if (trimmed.isEmpty()) continue
            val normalized = if (trimmed.startsWith("#HttpOnly_")) trimmed.removePrefix("#HttpOnly_") else trimmed
            if (normalized.startsWith("#")) continue
            val cols = normalized.split('\t')
            if (cols.size >= 7) {
                isNetscape = true
                val name = cols[5].trim()
                val value = cols.drop(6).joinToString("\t").trim()
                if (name.isNotEmpty()) netscapePairs[name] = value
            }
        }
        if (isNetscape && netscapePairs.isNotEmpty()) {
            return netscapePairs.entries.joinToString("; ") { "${it.key}=${it.value}" } to netscapePairs.size
        }

        // Raw Cookie header string
        val cleaned = text.replace(Regex("^cookie\\s*:\\s*", RegexOption.IGNORE_CASE), "")
            .replace(Regex("[\\r\\n]+"), "; ")
        val pairs = LinkedHashMap<String, String>()
        for (part in cleaned.split(';')) {
            val idx = part.indexOf('=')
            if (idx <= 0) continue
            val name = part.substring(0, idx).trim()
            val value = part.substring(idx + 1).trim()
            if (name.isNotEmpty() && !name.any { it.isWhitespace() }) {
                pairs[name] = value
            }
        }
        return pairs.entries.joinToString("; ") { "${it.key}=${it.value}" } to pairs.size
    }
}
