package com.opensave.video.download

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.opensave.video.model.DownloadRecord
import com.opensave.video.parser.JsonHelpers
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

class MediaDownloader(private val context: Context) {

    private val client = OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .build()

    data class ProgressUpdate(
        val percent: Int,
        val downloadedBytes: Long,
        val totalBytes: Long,
        val speedBytesPerSec: Long,
    )

    suspend fun downloadToGallery(
        url: String,
        headers: Map<String, String>,
        title: String,
        platformLabel: String,
        qualityLabel: String,
        kind: String, // "video" | "audio" | "image"
        ext: String,
        onProgress: (ProgressUpdate) -> Unit,
    ): DownloadRecord = withContext(Dispatchers.IO) {
        val id = UUID.randomUUID().toString()
        val safeTitle = JsonHelpers.sanitizeFileName(title, "opensave_${id.take(6)}")
        val fileName = "${safeTitle}_${id.take(6)}.$ext"
        val mimeType = when (ext.lowercase()) {
            "mp4" -> "video/mp4"
            "mp3" -> "audio/mpeg"
            "m4a" -> "audio/mp4"
            "png" -> "image/png"
            "webp" -> "image/webp"
            else -> "image/jpeg"
        }

        val tempFile = File(context.cacheDir, "dl_$id.$ext")
        try {
            // Probe Range support & final CDN URL
            var finalUrl = url
            var totalLength = -1L
            var supportsRange = false
            runCatching {
                val probeReq = buildRequest(url, headers, "bytes=0-0")
                client.newCall(probeReq).execute().use { resp ->
                    finalUrl = resp.request.url.toString()
                    val cr = resp.header("Content-Range").orEmpty()
                    val match = Regex("/(\\d+)$").find(cr)
                    if (resp.code == 206 && match != null) {
                        totalLength = match.groupValues[1].toLong()
                        supportsRange = totalLength >= 2L * 1024L * 1024L
                    }
                }
            }

            val downloaded = AtomicLong(0L)
            var lastTickMs = System.currentTimeMillis()
            var lastTickBytes = 0L

            fun reportProgress(delta: Long, total: Long) {
                val nowBytes = downloaded.addAndGet(delta)
                val nowMs = System.currentTimeMillis()
                val elapsed = nowMs - lastTickMs
                if (elapsed >= 350L || (total > 0L && nowBytes >= total)) {
                    val speed = if (elapsed > 0) ((nowBytes - lastTickBytes) * 1000L) / elapsed else 0L
                    lastTickMs = nowMs
                    lastTickBytes = nowBytes
                    val pct = if (total > 0L) ((nowBytes * 100L) / total).toInt().coerceIn(0, 99) else 0
                    onProgress(ProgressUpdate(pct, nowBytes, total, speed.coerceAtLeast(0L)))
                }
            }

            if (supportsRange && totalLength > 0L) {
                downloadParallel(finalUrl, headers, tempFile, totalLength) { delta ->
                    reportProgress(delta, totalLength)
                }
            } else {
                val req = buildRequest(finalUrl, headers)
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful || resp.body == null) {
                        throw IllegalStateException("源站下载失败 HTTP ${resp.code}")
                    }
                    val len = resp.body!!.contentLength()
                    FileOutputStream(tempFile).use { fos ->
                        resp.body!!.byteStream().use { input ->
                            val buf = ByteArray(32 * 1024)
                            while (true) {
                                val read = input.read(buf)
                                if (read <= 0) break
                                fos.write(buf, 0, read)
                                reportProgress(read.toLong(), len)
                            }
                        }
                    }
                }
            }

            val finalSize = tempFile.length()
            val savedUri = exportToMediaStore(tempFile, fileName, mimeType, kind)
            onProgress(ProgressUpdate(100, finalSize, finalSize, 0L))

            DownloadRecord(
                id = id,
                title = title,
                platformLabel = platformLabel,
                qualityLabel = qualityLabel,
                kind = kind,
                mimeType = mimeType,
                contentUri = savedUri,
                sizeBytes = finalSize,
                createdAtMs = System.currentTimeMillis(),
            )
        } finally {
            tempFile.delete()
        }
    }

    private suspend fun downloadParallel(
        url: String,
        headers: Map<String, String>,
        dest: File,
        totalLength: Long,
        onBytes: (Long) -> Unit,
    ) = coroutineScope {
        RandomAccessFile(dest, "rw").use { raf -> raf.setLength(totalLength) }
        val workers = 6
        val chunkSize = maxOf(2L * 1024L * 1024L, (totalLength + workers - 1) / workers)
        val ranges = mutableListOf<Pair<Long, Long>>()
        var start = 0L
        while (start < totalLength) {
            val end = minOf(totalLength - 1, start + chunkSize - 1)
            ranges.add(start to end)
            start = end + 1
        }

        ranges.map { (rangeStart, rangeEnd) ->
            async(Dispatchers.IO) {
                val req = buildRequest(url, headers, "bytes=$rangeStart-$rangeEnd")
                client.newCall(req).execute().use { resp ->
                    if (resp.code != 206 && resp.code != 200) {
                        throw IllegalStateException("分片下载失败 HTTP ${resp.code}")
                    }
                    val body = resp.body ?: throw IllegalStateException("空响应体")
                    RandomAccessFile(dest, "rw").use { raf ->
                        raf.seek(rangeStart)
                        body.byteStream().use { input ->
                            val buf = ByteArray(32 * 1024)
                            while (true) {
                                val read = input.read(buf)
                                if (read <= 0) break
                                raf.write(buf, 0, read)
                                onBytes(read.toLong())
                            }
                        }
                    }
                }
            }
        }.awaitAll()
    }

    private fun exportToMediaStore(source: File, fileName: String, mimeType: String, kind: String): String {
        val resolver = context.contentResolver
        val (collection, relativeDir) = when (kind) {
            "audio" -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI to "${Environment.DIRECTORY_MUSIC}/OpenSave"
            "image" -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI to "${Environment.DIRECTORY_PICTURES}/OpenSave"
            else -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI to "${Environment.DIRECTORY_MOVIES}/OpenSave"
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
                put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
                put(MediaStore.MediaColumns.RELATIVE_PATH, relativeDir)
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val uri = resolver.insert(collection, values)
                ?: throw IllegalStateException("无法写入系统媒体库")
            resolver.openOutputStream(uri)?.use { out ->
                FileInputStream(source).use { inp -> inp.copyTo(out) }
            }
            values.clear()
            values.put(MediaStore.MediaColumns.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            return uri.toString()
        } else {
            @Suppress("DEPRECATION")
            val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "OpenSave")
            dir.mkdirs()
            val outFile = File(dir, fileName)
            source.copyTo(outFile, overwrite = true)
            return outFile.toURI().toString()
        }
    }

    private fun buildRequest(url: String, headers: Map<String, String>, range: String? = null): Request {
        val b = Request.Builder().url(url)
        headers.forEach { (k, v) -> b.header(k, v) }
        if (range != null) b.header("Range", range)
        return b.build()
    }
}
