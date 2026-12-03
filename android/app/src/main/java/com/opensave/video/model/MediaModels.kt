package com.opensave.video.model

data class MediaFormat(
    val id: String,
    val kind: String, // "video" | "audio"
    val label: String,
    val quality: String,
    val badge: String,
    val ext: String,
    val url: String,
    val sizeBytes: Long = 0L,
)

data class SlideImage(
    val index: Int,
    val url: String,
    val ext: String,
)

data class ParsedMediaItem(
    val platform: String,
    val platformLabel: String,
    val mediaType: String, // "video" | "images"
    val id: String,
    val title: String,
    val authorName: String,
    val sourceUrl: String,
    val requestHeaders: Map<String, String>,
    val formats: List<MediaFormat>,
    val images: List<SlideImage>,
)

data class DownloadRecord(
    val id: String,
    val title: String,
    val platformLabel: String,
    val qualityLabel: String,
    val kind: String,
    val mimeType: String,
    val contentUri: String,
    val sizeBytes: Long,
    val createdAtMs: Long,
)

class ExtractorException(
    message: String,
    val hint: String = "",
    val suggestCookie: Boolean = false,
) : Exception(message)
