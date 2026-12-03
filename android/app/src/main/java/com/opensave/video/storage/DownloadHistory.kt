package com.opensave.video.storage

import android.content.Context
import com.opensave.video.model.DownloadRecord
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class DownloadHistory(context: Context) {
    private val file = File(context.filesDir, "download_history.json")

    fun list(): MutableList<DownloadRecord> {
        if (!file.exists()) return mutableListOf()
        return runCatching {
            val arr = JSONArray(file.readText(Charsets.UTF_8))
            val out = mutableListOf<DownloadRecord>()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                out.add(
                    DownloadRecord(
                        id = o.optString("id"),
                        title = o.optString("title"),
                        platformLabel = o.optString("platformLabel"),
                        qualityLabel = o.optString("qualityLabel"),
                        kind = o.optString("kind"),
                        mimeType = o.optString("mimeType"),
                        contentUri = o.optString("contentUri"),
                        sizeBytes = o.optLong("sizeBytes"),
                        createdAtMs = o.optLong("createdAtMs"),
                    )
                )
            }
            out
        }.getOrElse { mutableListOf() }
    }

    fun add(record: DownloadRecord) {
        val current = list()
        current.add(0, record)
        save(current.take(150))
    }

    fun remove(id: String) {
        val current = list().filterNot { it.id == id }
        save(current)
    }

    private fun save(records: List<DownloadRecord>) {
        val arr = JSONArray()
        for (r in records) {
            arr.put(
                JSONObject().apply {
                    put("id", r.id)
                    put("title", r.title)
                    put("platformLabel", r.platformLabel)
                    put("qualityLabel", r.qualityLabel)
                    put("kind", r.kind)
                    put("mimeType", r.mimeType)
                    put("contentUri", r.contentUri)
                    put("sizeBytes", r.sizeBytes)
                    put("createdAtMs", r.createdAtMs)
                }
            )
        }
        file.writeText(arr.toString(), Charsets.UTF_8)
    }
}
