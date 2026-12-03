package com.opensave.video

import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.LayoutInflater
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.opensave.video.databinding.ActivityMainBinding
import com.opensave.video.download.MediaDownloader
import com.opensave.video.model.DownloadRecord
import com.opensave.video.model.ExtractorException
import com.opensave.video.model.MediaFormat
import com.opensave.video.model.ParsedMediaItem
import com.opensave.video.parser.MediaParsers
import com.opensave.video.parser.UrlExtractor
import com.opensave.video.storage.CookiePrefs
import com.opensave.video.storage.DownloadHistory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var cookiePrefs: CookiePrefs
    private lateinit var history: DownloadHistory
    private lateinit var parsers: MediaParsers
    private lateinit var downloader: MediaDownloader

    private val scope = CoroutineScope(Dispatchers.Main + Job())

    private var parsedItems: List<ParsedMediaItem> = emptyList()
    private var selectedItemIdx: Int = 0
    private var selectedFormat: MediaFormat? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        // Ensure clean status bar & gesture navigation bar spacing on Android 15+ edge-to-edge
        ViewCompat.setOnApplyWindowInsetsListener(binding.rootContainer) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        cookiePrefs = CookiePrefs(this)
        history = DownloadHistory(this)
        parsers = MediaParsers(cookiePrefs)
        downloader = MediaDownloader(this)

        setupUiEvents()
        renderDownloads()
        handleIncomingShareIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncomingShareIntent(intent)
    }

    override fun onDestroy() {
        super.onDestroy()
        scope.cancel()
    }

    private fun handleIncomingShareIntent(intent: Intent?) {
        if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            val shared = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty().trim()
            if (shared.isNotBlank()) {
                switchTab(home = true)
                binding.etLink.setText(shared)
                startParse()
            }
        }
    }

    private fun setupUiEvents() {
        binding.navHome.setOnClickListener { switchTab(home = true) }
        binding.navDownloads.setOnClickListener { switchTab(home = false) }
        binding.btnHelp.setOnClickListener { showHelpDialog() }
        binding.btnCookies.setOnClickListener { showCookieDialog() }

        binding.etLink.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                syncInputUi()
            }
        })

        binding.btnPaste.setOnClickListener {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clipText = cm.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty().trim()
            if (clipText.isBlank()) {
                Toast.makeText(this, "剪贴板为空，请先复制分享链接", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            binding.etLink.setText(clipText)
            startParse()
        }

        binding.btnParse.setOnClickListener { startParse() }
        binding.btnDownloadSelected.setOnClickListener { downloadSelectedFormat() }
        binding.btnDownloadAllImages.setOnClickListener { downloadAllSlideImages() }
    }

    private fun switchTab(home: Boolean) {
        binding.viewHome.visibility = if (home) View.VISIBLE else View.GONE
        binding.viewDownloads.visibility = if (home) View.GONE else View.VISIBLE

        binding.navHome.setBackgroundResource(if (home) R.drawable.bg_nav_active else R.drawable.bg_nav_inactive)
        binding.navHome.setTextColor(ContextCompat.getColor(this, if (home) R.color.white else R.color.text_primary))

        binding.navDownloads.setBackgroundResource(if (!home) R.drawable.bg_nav_active else R.drawable.bg_nav_inactive)
        binding.navDownloads.setTextColor(ContextCompat.getColor(this, if (!home) R.color.white else R.color.text_primary))

        if (!home) renderDownloads()
    }

    private fun syncInputUi() {
        val raw = binding.etLink.text?.toString().orEmpty().trim()
        val hasText = raw.isNotEmpty()
        binding.btnParse.visibility = if (hasText) View.VISIBLE else View.GONE
        binding.btnPaste.text = if (hasText) "重新黏贴" else getString(R.string.btn_paste)

        val extracted = if (hasText) UrlExtractor.extract(raw) else null
        if (extracted != null && extracted != raw) {
            binding.tvExtractedHint.text = "自动提取：$extracted"
            binding.tvExtractedHint.visibility = View.VISIBLE
        } else {
            binding.tvExtractedHint.visibility = View.GONE
        }
    }

    private fun startParse() {
        val raw = binding.etLink.text?.toString().orEmpty().trim()
        if (raw.isEmpty()) {
            Toast.makeText(this, "请先粘贴链接", Toast.LENGTH_SHORT).show()
            return
        }

        binding.boxError.visibility = View.GONE
        binding.cardResult.visibility = View.GONE
        binding.progressParse.visibility = View.VISIBLE
        binding.btnParse.isEnabled = false

        scope.launch {
            try {
                val items = withContext(Dispatchers.IO) { parsers.parseInput(raw) }
                parsedItems = items
                selectedItemIdx = 0
                renderResult()
            } catch (e: ExtractorException) {
                binding.tvErrorTitle.text = e.message ?: "解析失败"
                binding.tvErrorHint.text = e.hint
                binding.boxError.visibility = View.VISIBLE
            } catch (e: Exception) {
                binding.tvErrorTitle.text = "解析出错"
                binding.tvErrorHint.text = e.message ?: "请检查网络连接后重试"
                binding.boxError.visibility = View.VISIBLE
            } finally {
                binding.progressParse.visibility = View.GONE
                binding.btnParse.isEnabled = true
            }
        }
    }

    private fun renderResult() {
        val item = parsedItems.getOrNull(selectedItemIdx) ?: return
        binding.cardResult.visibility = View.VISIBLE
        binding.boxProgress.visibility = View.GONE
        binding.tvResultPlatform.text = item.platformLabel
        binding.tvResultBadge.text = if (item.mediaType == "images") "图集 ${item.images.size} 张" else "无水印"
        binding.tvResultAuthor.text = item.authorName
        binding.tvResultTitle.text = item.title

        // Multi-video tabs for WeChat articles with >1 video
        binding.containerItemTabs.removeAllViews()
        if (parsedItems.size > 1) {
            binding.containerItemTabs.visibility = View.VISIBLE
            parsedItems.indices.forEach { idx ->
                val tab = TextView(this).apply {
                    text = "视频 ${idx + 1}"
                    textSize = 12f
                    setPadding(26, 12, 26, 12)
                    setBackgroundResource(if (idx == selectedItemIdx) R.drawable.bg_nav_active else R.drawable.bg_nav_inactive)
                    setTextColor(ContextCompat.getColor(this@MainActivity, if (idx == selectedItemIdx) R.color.white else R.color.text_primary))
                    setOnClickListener {
                        selectedItemIdx = idx
                        renderResult()
                    }
                }
                val lp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
                lp.marginEnd = 16
                binding.containerItemTabs.addView(tab, lp)
            }
        } else {
            binding.containerItemTabs.visibility = View.GONE
        }

        // Format list
        binding.containerFormats.removeAllViews()
        selectedFormat = item.formats.firstOrNull()
        val inflater = LayoutInflater.from(this)
        for (fmt in item.formats) {
            val row = inflater.inflate(R.layout.item_format, binding.containerFormats, false)
            val tvLabel = row.findViewById<TextView>(R.id.tvFormatLabel)
            val tvSub = row.findViewById<TextView>(R.id.tvFormatSub)
            val tvBadge = row.findViewById<TextView>(R.id.tvFormatBadge)
            tvLabel.text = fmt.label
            tvSub.text = buildString {
                append(fmt.ext.uppercase())
                if (fmt.sizeBytes > 0) append(" · ${formatBytes(fmt.sizeBytes)}")
            }
            tvBadge.text = fmt.badge
            row.alpha = if (fmt == selectedFormat) 1.0f else 0.72f
            row.setOnClickListener {
                selectedFormat = fmt
                for (i in 0 until binding.containerFormats.childCount) {
                    binding.containerFormats.getChildAt(i).alpha =
                        if (item.formats.getOrNull(i) == fmt) 1.0f else 0.72f
                }
            }
            binding.containerFormats.addView(row)
        }

        binding.btnDownloadSelected.visibility = if (item.formats.isNotEmpty()) View.VISIBLE else View.GONE
        binding.btnDownloadAllImages.visibility = if (item.images.isNotEmpty()) View.VISIBLE else View.GONE
        binding.btnDownloadAllImages.text = "保存全部 ${item.images.size} 张高清图集到相册"
    }

    private fun downloadSelectedFormat() {
        val item = parsedItems.getOrNull(selectedItemIdx) ?: return
        val fmt = selectedFormat ?: return

        binding.btnDownloadSelected.isEnabled = false
        binding.boxProgress.visibility = View.VISIBLE
        binding.pbDownload.progress = 0
        binding.tvProgressLabel.text = "正在开启 6 线程加速下载..."

        scope.launch {
            try {
                val record = downloader.downloadToGallery(
                    url = fmt.url,
                    headers = item.requestHeaders,
                    title = item.title,
                    platformLabel = item.platformLabel,
                    qualityLabel = fmt.label,
                    kind = if (fmt.kind == "audio") "audio" else "video",
                    ext = fmt.ext,
                ) { prog ->
                    runOnUiThread {
                        binding.pbDownload.progress = prog.percent
                        val speed = if (prog.speedBytesPerSec > 0) " · ${formatBytes(prog.speedBytesPerSec)}/s" else ""
                        binding.tvProgressLabel.text = "下载中 ${prog.percent}% (${formatBytes(prog.downloadedBytes)})$speed"
                    }
                }
                history.add(record)
                binding.tvProgressLabel.text = "已保存到系统相册 / 音乐（${formatBytes(record.sizeBytes)}）"
                Toast.makeText(this@MainActivity, "保存成功！可在相册或「下载」页查看", Toast.LENGTH_LONG).show()
                renderDownloads()
            } catch (e: Exception) {
                binding.tvProgressLabel.text = "下载失败：${e.message}"
                Toast.makeText(this@MainActivity, "下载失败：${e.message}", Toast.LENGTH_LONG).show()
            } finally {
                binding.btnDownloadSelected.isEnabled = true
            }
        }
    }

    private fun downloadAllSlideImages() {
        val item = parsedItems.getOrNull(selectedItemIdx) ?: return
        if (item.images.isEmpty()) return

        binding.btnDownloadAllImages.isEnabled = false
        binding.boxProgress.visibility = View.VISIBLE

        scope.launch {
            var savedCount = 0
            try {
                for ((idx, img) in item.images.withIndex()) {
                    binding.tvProgressLabel.text = "正在保存图集 ${idx + 1} / ${item.images.size}..."
                    binding.pbDownload.progress = ((idx * 100) / item.images.size)
                    val rec = downloader.downloadToGallery(
                        url = img.url,
                        headers = item.requestHeaders,
                        title = "${item.title}_图${idx + 1}",
                        platformLabel = item.platformLabel,
                        qualityLabel = "图集 #${idx + 1}",
                        kind = "image",
                        ext = img.ext,
                    ) { }
                    history.add(rec)
                    savedCount += 1
                }
                binding.pbDownload.progress = 100
                binding.tvProgressLabel.text = "已保存全部 $savedCount 张无水印图片到相册 Pictures/OpenSave"
                Toast.makeText(this@MainActivity, "全部 $savedCount 张图片已存入相册！", Toast.LENGTH_LONG).show()
                renderDownloads()
            } catch (e: Exception) {
                binding.tvProgressLabel.text = "已保存 $savedCount 张，部分失败：${e.message}"
            } finally {
                binding.btnDownloadAllImages.isEnabled = true
            }
        }
    }

    private fun renderDownloads() {
        val list = history.list()
        binding.containerDownloads.removeAllViews()
        binding.tvDownloadsEmpty.visibility = if (list.isEmpty()) View.VISIBLE else View.GONE
        binding.tvDownloadsSummary.text = "共 ${list.size} 条记录 · 已写入系统相册 / 音乐目录"

        val inflater = LayoutInflater.from(this)
        for (rec in list) {
            val card = inflater.inflate(R.layout.item_download, binding.containerDownloads, false)
            card.findViewById<TextView>(R.id.tvDlTitle).text = rec.title
            card.findViewById<TextView>(R.id.tvDlMeta).text =
                "${rec.platformLabel} · ${rec.qualityLabel} · ${formatBytes(rec.sizeBytes)}"

            card.findViewById<TextView>(R.id.btnDlOpen).setOnClickListener { openRecord(rec) }
            card.findViewById<TextView>(R.id.btnDlDelete).setOnClickListener {
                history.remove(rec.id)
                renderDownloads()
            }
            binding.containerDownloads.addView(card)
        }
    }

    private fun openRecord(rec: DownloadRecord) {
        runCatching {
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(Uri.parse(rec.contentUri), rec.mimeType)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(intent)
        }.onFailure {
            Toast.makeText(this, "请直接在手机相册（Movies/OpenSave）中查看", Toast.LENGTH_SHORT).show()
        }
    }

    private fun showCookieDialog() {
        val platforms = arrayOf("抖音 (douyin)", "小红书 (xiaohongshu)", "微信 (wechat)")
        val keys = arrayOf("douyin", "xiaohongshu", "wechat")
        AlertDialog.Builder(this)
            .setTitle("选择要配置 Cookie 的平台")
            .setItems(platforms) { _, which ->
                val key = keys[which]
                val input = EditText(this).apply {
                    hint = "粘贴 Cookie 请求头、JSON 或 cookies.txt"
                    setLines(4)
                }
                val status = if (cookiePrefs.hasCookie(key)) "当前已配置" else "当前未配置"
                AlertDialog.Builder(this)
                    .setTitle("${platforms[which]} · $status")
                    .setView(input)
                    .setPositiveButton("保存") { _, _ ->
                        runCatching {
                            val cnt = cookiePrefs.saveCookie(key, input.text.toString())
                            Toast.makeText(this, "已本地保存 $cnt 项 Cookie", Toast.LENGTH_SHORT).show()
                        }.onFailure {
                            Toast.makeText(this, it.message ?: "格式无效", Toast.LENGTH_SHORT).show()
                        }
                    }
                    .setNeutralButton("清除") { _, _ ->
                        cookiePrefs.clearCookie(key)
                        Toast.makeText(this, "已清除", Toast.LENGTH_SHORT).show()
                    }
                    .setNegativeButton("取消", null)
                    .show()
            }
            .show()
    }

    private fun showHelpDialog() {
        AlertDialog.Builder(this)
            .setTitle("OpenSave 开源版使用说明")
            .setMessage(
                "1. 抖音 / 小红书 / 微信公众号文章：\n" +
                    "直接复制分享文案或文章链接，回到本软件点「黏贴」即可自动提取无水印视频、图集或实况图；也支持在抖音/小红书点「分享 → 更多 → OpenSave」直达！\n\n" +
                    "2. 关于微信视频号：\n" +
                    "视频号不提供公开网页链接且媒体流受客户端专有加密保护，暂不支持纯链接下载。\n\n" +
                    "3. 开源与合规：\n" +
                    "本项目以 MIT 协议开源（github.com/maxudong916/opensave-video），完全免费无广告。仅供个人学习与合理离线收藏，请尊重原创版权。"
            )
            .setPositiveButton("知道了", null)
            .show()
    }

    private fun formatBytes(bytes: Long): String {
        if (bytes <= 0L) return "0 B"
        val units = arrayOf("B", "KB", "MB", "GB")
        var v = bytes.toDouble()
        var i = 0
        while (v >= 1024.0 && i < units.lastIndex) {
            v /= 1024.0
            i += 1
        }
        return if (i == 0) "${v.toInt()} B" else String.format("%.1f %s", v, units[i])
    }
}
