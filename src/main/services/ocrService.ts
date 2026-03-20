import { BrowserWindow, app } from 'electron'
import { join, basename, extname, dirname } from 'path'
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, copyFileSync, rmSync } from 'fs'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { createServer } from 'net'
import { createHash } from 'crypto'
import { v4 as uuidv4 } from 'uuid'
import log from 'electron-log/main'
import { ProjectService } from './projectService'
import { EmbeddingService } from './embeddingService'
import { SettingsService, type Settings } from './settingsService'
import { LlamaCppBinaryService } from './llamaCppBinaryService'

export interface Document {
  id: string
  name: string
  originalPath: string
  outputPath: string
  markdownPath: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
  error?: string
  createdAt: string
  updatedAt: string
  size: number
  pageCount?: number
}

export interface OCRResult {
  success: boolean
  markdown?: string
  json?: any
  error?: string
}

class OCRService {
  private static instance: OCRService
  private static readonly PDF_RENDER_TIMEOUT_MS = 10 * 60 * 1000
  private static readonly PDF_OCR_BATCH_SIZE = 10
  private static readonly OCR_SERVER_PORT_PREFERRED = 18080
  private static readonly OCR_SERVER_PORT_SCAN_RANGE = 30
  private static readonly OCR_SERVER_IDLE_SHUTDOWN_MS = 5 * 60 * 1000
  private progress: { total: number; processed: number; current: string } = {
    total: 0,
    processed: 0,
    current: ''
  }
  private serverProcess: ChildProcessWithoutNullStreams | null = null
  private serverModelPath: string | null = null
  private serverMmprojPath: string | null = null
  private serverPort: number | null = null
  private serverCtxSize: number | null = null
  private serverParallelSlots: number | null = null
  private serverIdleTimer: NodeJS.Timeout | null = null
  private abortedDocuments: Set<string> = new Set()
  private static readonly OCR_PROMPT = ``

  private constructor() { }

  public abortDocument(documentId: string): void {
    this.abortedDocuments.add(documentId)
  }

  public clearAbort(documentId: string): void {
    this.abortedDocuments.delete(documentId)
  }

  private writeRuntimeLog(level: 'info' | 'warn' | 'error', message: string): void {
    if (level === 'error') {
      log.error(message)
      return
    }
    if (level === 'warn') {
      log.warn(message)
      return
    }
    log.info(message)
  }

  private emitProcessLog(
    projectId: string,
    documentId: string,
    level: 'info' | 'warn' | 'error',
    message: string
  ): void {
    this.writeRuntimeLog(level, `[OCR][${projectId}][${documentId}] ${message}`)
    const payload = {
      projectId,
      documentId,
      level,
      message,
      timestamp: new Date().toISOString()
    }
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('document:processLog', payload)
    }
  }

  private normalizeOcrMode(mode: string): 'local' {
    return 'local'
  }

  private pdfjsInstance: any = null;
  private async getPdfjs(): Promise<any> {
    if (!this.pdfjsInstance) {
      try {
        this.pdfjsInstance = await import('pdfjs-dist/legacy/build/pdf.mjs');
      } catch (e) {
        this.pdfjsInstance = require('pdfjs-dist/legacy/build/pdf.js');
      }
    }
    return this.pdfjsInstance;
  }

  private isGarbledFontOutput(str: string): boolean {
    if (str.length < 3) return false;
    let privateUseCount = 0;
    let arabicCount = 0;
    let latinExtendedCount = 0;
    let basicLatinLetterCount = 0;
    let suspiciousCount = 0;
    let controlCharCount = 0;
    let normalCharCount = 0;

    for (const char of str) {
      const code = char.charCodeAt(0);
      if (
        (code >= 0x00 && code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
        (code >= 0x80 && code <= 0x9f)
      ) {
        controlCharCount++;
      } else if (code >= 0xe000 && code <= 0xf8ff) {
        privateUseCount++;
      } else if ((code >= 0x600 && code <= 0x6ff) || (code >= 0x750 && code <= 0x77f) || (code >= 0x8a0 && code <= 0x8ff)) {
        arabicCount++;
      } else if ((code >= 0x100 && code <= 0x24f) || (code >= 0x1e00 && code <= 0x1eff)) {
        latinExtendedCount++;
      } else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
        basicLatinLetterCount++;
        normalCharCount++;
      } else if (
        (code >= 0x700 && code <= 0x7ff) ||
        (code >= 0x800 && code <= 0x83f) ||
        (code >= 0xfff0 && code <= 0xffff) ||
        (code >= 0x2500 && code <= 0x25ff) ||
        (code >= 0x0300 && code <= 0x036f)
      ) {
        suspiciousCount++;
      } else if ((code >= 0x20 && code <= 0x7e) || code === 0x09 || code === 0x0a || code === 0x0d) {
        normalCharCount++;
      }
    }
    const totalChars = str.length;
    if (controlCharCount > 0 && controlCharCount > normalCharCount) return true;
    if (privateUseCount >= 2) return true;
    if (arabicCount >= 2 && latinExtendedCount >= 2) return true;
    if (suspiciousCount >= 3 || suspiciousCount > totalChars * 0.2) return true;
    if (latinExtendedCount > totalChars * 0.3 && basicLatinLetterCount < totalChars * 0.2) return true;
    if ((arabicCount >= 1 || suspiciousCount >= 1) && latinExtendedCount >= 3) return true;
    return false;
  }

  private async extractTextFromPdfPage(page: any): Promise<{ text: string; isGarbled: boolean; textLength: number; hasImages: boolean }> {
    const textContent = await page.getTextContent();
    let garbledCount = 0;
    let normalCount = 0;
    const items: any[] = [];

    for (const item of textContent.items) {
      if (!item.str || item.str.trim() === '') continue;
      if (this.isGarbledFontOutput(item.str)) {
        garbledCount++;
        continue;
      }
      normalCount++;
      const transform = item.transform;
      const x = transform[4];
      const y = transform[5];
      const width = item.width;
      const height = item.height;
      items.push({ str: item.str, x, y, width, height });
    }

    let hasImages = false;
    try {
      const opList = await page.getOperatorList();
      const pdfjs = await this.getPdfjs();
      hasImages = opList.fnArray.includes(pdfjs.OPS.paintImageXObject) || opList.fnArray.includes(pdfjs.OPS.paintJpegXObject);
    } catch (e) {
      log.warn('Could not extract operator list for images checking:', e);
    }

    const isGarbled = garbledCount > 0 && garbledCount > normalCount * 0.2;
    if (items.length === 0) {
      return { text: '', isGarbled, textLength: 0, hasImages };
    }

    const Y_TOLERANCE = 5;
    items.sort((a, b) => {
      if (Math.abs(a.y - b.y) < Y_TOLERANCE) {
        return a.x - b.x;
      }
      return b.y - a.y;
    });

    const lines: any[][] = [];
    let currentLine: any[] = [items[0]];
    let currentY = items[0].y;

    for (let i = 1; i < items.length; i++) {
      const item = items[i];
      if (Math.abs(item.y - currentY) < Y_TOLERANCE) {
        currentLine.push(item);
      } else {
        lines.push(currentLine);
        currentLine = [item];
        currentY = item.y;
      }
    }
    lines.push(currentLine);

    const textLines = lines.map(line => {
      line.sort((a, b) => a.x - b.x);
      let lineStr = '';
      let lastRight = -1;
      for (const item of line) {
        if (lastRight !== -1) {
          const gap = item.x - lastRight;
          if (gap > (item.width / Math.max(item.str.length, 1)) * 0.5) {
            lineStr += ' ';
          }
          if (gap > 20) {
            lineStr += '    ';
          }
        }
        lineStr += item.str;
        lastRight = item.x + item.width;
      }
      return lineStr;
    });

    const text = textLines.join('\n');
    return { text, isGarbled, textLength: text.length, hasImages };
  }

  private getGhostscriptCommand(): string {
    const candidates = [
      process.env.DOCMIND_GS_PATH,
      '/opt/homebrew/bin/gs',
      '/usr/local/bin/gs',
      'gs'
    ].filter((item): item is string => Boolean(item && item.trim()))

    for (const candidate of candidates) {
      try {
        if (candidate === 'gs' || existsSync(candidate)) {
          return candidate
        }
      } catch {
        // ignore
      }
    }
    return 'gs'
  }

  private resolveLocalOcrModelPath(): string | null {
    const settings = SettingsService.getInstance().getSettings()
    const ocrMode = settings.ocrMode

    const modelDirCandidates = [
      join(app.getPath('userData'), 'models'),
      join(process.env.HOME || '', 'Library/Application Support/docmind/models')
    ]

    for (const modelDir of modelDirCandidates) {
      if (!modelDir || !existsSync(modelDir)) continue
      const files = readdirSync(modelDir)

      // 如果设置里指定了具体模型文件名，优先使用
      if (ocrMode && ocrMode !== 'local') {
        const specificModel = files.find(file => file === ocrMode)
        if (specificModel) {
          return join(modelDir, specificModel)
        }
      }

      // 提取符合 PaddleOCR 且非 mmproj 的主模型
      const ocrModel = files.find((file) => /^PaddleOCR-VL.*\.gguf$/i.test(file) && !file.toLowerCase().startsWith('mmproj'))
      if (ocrModel) {
        return join(modelDir, ocrModel)
      }
    }
    return null
  }

  private resolveLocalMmprojPath(): string | null {
    const modelPath = this.resolveLocalOcrModelPath()
    if (!modelPath) return null

    const modelDir = dirname(modelPath)
    if (!existsSync(modelDir)) return null

    const files = readdirSync(modelDir)
    const mmprojModel = files.find((file) => {
      const name = file.toLowerCase()
      return name.startsWith('mmproj') && name.endsWith('.gguf')
    })
    if (mmprojModel) {
      return join(modelDir, mmprojModel)
    }
    return null
  }

  private async runCommandWithLogs(
    projectId: string,
    documentId: string,
    command: string,
    args: string[],
    timeoutMs: number
  ): Promise<{ stdout: string; stderr: string }> {
    return await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(command, args, {
        stdio: ['ignore', 'pipe', 'pipe']
      })

      let stdoutBuffer = ''
      let stderrBuffer = ''
      let stdoutAll = ''
      let stderrAll = ''
      let timeoutHandle: NodeJS.Timeout | undefined

      const flushLines = (
        text: string,
        level: 'info' | 'warn' | 'error'
      ): string => {
        const normalized = text.replace(/\r/g, '\n')
        const lines = normalized.split('\n')
        for (let i = 0; i < lines.length - 1; i++) {
          const line = lines[i].trim()
          if (line) {
            this.emitProcessLog(projectId, documentId, level, line)
          }
        }
        return lines[lines.length - 1] || ''
      }

      child.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf-8')
        stdoutAll += text
        stdoutBuffer += text
        stdoutBuffer = flushLines(stdoutBuffer, 'info')
      })

      child.stderr?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf-8')
        stderrAll += text
        stderrBuffer += text
        stderrBuffer = flushLines(stderrBuffer, 'warn')
      })

      child.on('error', (error) => {
        if (timeoutHandle) clearTimeout(timeoutHandle)
        reject(error)
      })

      child.on('close', (code, signal) => {
        if (timeoutHandle) clearTimeout(timeoutHandle)
        if (stdoutBuffer.trim()) {
          this.emitProcessLog(projectId, documentId, 'info', stdoutBuffer.trim())
        }
        if (stderrBuffer.trim()) {
          this.emitProcessLog(projectId, documentId, 'warn', stderrBuffer.trim())
        }
        if (code === 0) {
          resolve({ stdout: stdoutAll, stderr: stderrAll })
          return
        }
        const reason = signal ? `signal=${signal}` : `exitCode=${code}`
        const failureDetail = [
          `Command failed: ${command} ${args.join(' ')} (${reason})`,
          '----- stdout begin -----',
          stdoutAll || '<empty>',
          '----- stdout end -----',
          '----- stderr begin -----',
          stderrAll || '<empty>',
          '----- stderr end -----'
        ].join('\n')
        this.writeRuntimeLog('error', failureDetail)
        reject(new Error(failureDetail))
      })

      timeoutHandle = setTimeout(() => {
        this.emitProcessLog(projectId, documentId, 'error', `OCR执行超时（${Math.floor(timeoutMs / 1000)}s），已终止进程`)
        child.kill('SIGTERM')
      }, timeoutMs)
    })
  }

  private async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms))
  }

  private async isServerHealthy(): Promise<boolean> {
    if (!this.serverPort) return false
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 2000)
    try {
      const response = await fetch(`http://127.0.0.1:${this.serverPort}/health`, {
        method: 'GET',
        signal: controller.signal
      })
      return response.ok
    } catch {
      return false
    } finally {
      clearTimeout(timeout)
    }
  }

  private async stopLlamaServer(projectId: string, documentId: string): Promise<void> {
    if (this.serverIdleTimer) {
      clearTimeout(this.serverIdleTimer)
      this.serverIdleTimer = null
    }
    if (!this.serverProcess) return
    try {
      this.emitProcessLog(projectId, documentId, 'info', '正在关闭 OCR server...')
      this.serverProcess.kill('SIGTERM')
    } catch {
      // ignore
    } finally {
      this.serverProcess = null
      this.serverModelPath = null
      this.serverMmprojPath = null
      this.serverPort = null
      this.serverCtxSize = null
      this.serverParallelSlots = null
    }
  }

  private scheduleServerShutdown(projectId: string, documentId: string): void {
    if (this.serverIdleTimer) {
      clearTimeout(this.serverIdleTimer)
    }
    this.serverIdleTimer = setTimeout(() => {
      void this.stopLlamaServer(projectId, documentId)
    }, OCRService.OCR_SERVER_IDLE_SHUTDOWN_MS)
    this.emitProcessLog(
      projectId,
      documentId,
      'info',
      `OCR server 空闲自动关闭计时已启动（${Math.floor(OCRService.OCR_SERVER_IDLE_SHUTDOWN_MS / 1000)}s）`
    )
  }

  private async ensureLlamaServer(
    projectId: string,
    documentId: string,
    modelPath: string,
    mmprojPath: string
  ): Promise<void> {
    if (this.serverIdleTimer) {
      clearTimeout(this.serverIdleTimer)
      this.serverIdleTimer = null
    }

    const settings = SettingsService.getInstance().getSettings()
    const targetCtxSize = settings.ocrContextSize || 8192
    const targetParallelSlots = settings.ocrParallelSlots || 1

    const alive = this.serverProcess && !this.serverProcess.killed
    if (
      alive &&
      this.serverModelPath === modelPath &&
      this.serverMmprojPath === mmprojPath &&
      this.serverCtxSize === targetCtxSize &&
      this.serverParallelSlots === targetParallelSlots
    ) {
      if (await this.isServerHealthy()) {
        this.emitProcessLog(projectId, documentId, 'info', '复用已启动的 OCR server')
        return
      }
      await this.stopLlamaServer(projectId, documentId)
    } else if (alive) {
      await this.stopLlamaServer(projectId, documentId)
    }

    const llamaCppBinaryService = LlamaCppBinaryService.getInstance()
    const serverPath = llamaCppBinaryService.getBinaryPath('llama-server')
    if (!serverPath) {
      throw new Error('未找到 llama-server 可执行文件，请先安装 llama.cpp runtime')
    }

    const preferred = OCRService.OCR_SERVER_PORT_PREFERRED
    const candidatePort = await this.findAvailablePort(preferred, preferred + OCRService.OCR_SERVER_PORT_SCAN_RANGE)
    this.serverPort = candidatePort

    const args = [
      '-m',
      modelPath,
      '--mmproj',
      mmprojPath,
      '--port',
      String(candidatePort),
      '--ctx-size',
      String(targetCtxSize),
      '-np',
      String(targetParallelSlots)
    ]

    this.emitProcessLog(projectId, documentId, 'info', `启动 OCR server: ${serverPath} ${args.join(' ')}`)
    this.serverProcess = spawn(serverPath, args, {
      stdio: ['ignore', 'pipe', 'pipe']
    })
    this.serverModelPath = modelPath
    this.serverMmprojPath = mmprojPath
    this.serverCtxSize = targetCtxSize
    this.serverParallelSlots = targetParallelSlots

    this.serverProcess.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf-8').trim()
      if (text) {
        this.emitProcessLog(projectId, documentId, 'info', `[server] ${text}`)
      }
    })
    this.serverProcess.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf-8').trim()
      if (text) {
        this.emitProcessLog(projectId, documentId, 'warn', `[server] ${text}`)
      }
    })
    this.serverProcess.on('exit', (code, signal) => {
      this.emitProcessLog(projectId, documentId, 'warn', `OCR server 已退出(code=${code ?? 'null'}, signal=${signal ?? 'null'})`)
      this.serverProcess = null
      this.serverModelPath = null
      this.serverMmprojPath = null
      this.serverPort = null
      this.serverCtxSize = null
      this.serverParallelSlots = null
    })

    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      if (await this.isServerHealthy()) {
        this.emitProcessLog(projectId, documentId, 'info', `OCR server 就绪: http://127.0.0.1:${candidatePort}`)
        return
      }
      if (!this.serverProcess) {
        break
      }
      await this.sleep(500)
    }
    throw new Error('llama-server 启动超时')
  }

  private async canBindPort(port: number): Promise<boolean> {
    return await new Promise<boolean>((resolve) => {
      const tester = createServer()
      tester.unref()
      tester.once('error', () => resolve(false))
      tester.listen(port, '127.0.0.1', () => {
        tester.close(() => resolve(true))
      })
    })
  }

  private async findAvailablePort(startPort: number, endPort: number): Promise<number> {
    for (let port = startPort; port <= endPort; port++) {
      if (await this.canBindPort(port)) {
        return port
      }
    }
    throw new Error(`未找到可用端口（扫描范围 ${startPort}-${endPort}）`)
  }

  private toBase64(imagePath: string): string {
    return readFileSync(imagePath).toString('base64')
  }

  private shortHash(input: string): string {
    return createHash('sha1').update(input).digest('hex').slice(0, 10)
  }

  private previewForLog(input: string, maxLen = 240): string {
    const normalized = input
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n')
      .replace(/\t/g, '\\t')
      .replace(/\u0000/g, '\\0')
    if (normalized.length <= maxLen) {
      return normalized
    }
    return `${normalized.slice(0, maxLen)}...<trimmed:${normalized.length - maxLen}>`
  }

  private extractContentText(data: any): string {
    const content = data?.content
    if (typeof content === 'string') {
      return content.trim()
    }
    if (Array.isArray(content)) {
      const text = content
        .map((item: any) => (typeof item === 'string' ? item : item?.text || ''))
        .join('\n')
        .trim()
      if (text) {
        return text
      }
    }
    return ''
  }

  private isLowQualityOcrOutput(text: string): { bad: boolean; reason?: string } {
    const t = text.trim()
    if (!t) return { bad: true, reason: 'empty' }
    if (/^[。.\-_\s]+$/.test(t)) {
      return { bad: true, reason: 'only-punctuation' }
    }
    if (/请按照要求填写|不要添加任何|不要添加任何说明|不要添加任何备注/.test(t)) {
      return { bad: true, reason: 'instruction-echo' }
    }
    if (/^。?\s*#{1,3}\s*摘要/m.test(t)) {
      return { bad: true, reason: 'summary-template' }
    }
    if ((t.match(/不要添加/g) || []).length >= 3) {
      return { bad: true, reason: 'repeated-policy-phrase' }
    }

    // 单行/段内高频短语复读（如“党的基本方略”反复出现）
    const repeatedPhrasePattern = /([\u4e00-\u9fa5]{4,12})(?:[，、。\s\n\-:：]{0,4}\1){4,}/
    if (repeatedPhrasePattern.test(t)) {
      return { bad: true, reason: 'repeated-chinese-phrase' }
    }

    const chunks = t
      .split(/[\s，。,；;：:、()\[\]（）【】]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 4)
    if (chunks.length >= 20) {
      const counts = new Map<string, number>()
      for (const c of chunks) {
        counts.set(c, (counts.get(c) || 0) + 1)
      }
      let maxToken = ''
      let maxCount = 0
      for (const [token, count] of counts.entries()) {
        if (count > maxCount) {
          maxCount = count
          maxToken = token
        }
      }
      if (maxCount >= 8 && maxCount / chunks.length >= 0.2) {
        return { bad: true, reason: `token-repeat(${maxToken}:${maxCount}/${chunks.length})` }
      }
    }

    const longLines = t
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length >= 140)
    if (longLines.length > 0) {
      for (const line of longLines) {
        const m = line.match(/([\u4e00-\u9fa5]{4,12})/g) || []
        const counts = new Map<string, number>()
        for (const token of m) {
          counts.set(token, (counts.get(token) || 0) + 1)
        }
        for (const [token, count] of counts.entries()) {
          if (count >= 6) {
            return { bad: true, reason: `long-line-repeat(${token}:${count})` }
          }
        }
      }
    }

    const lines = t.split('\n').map((line) => line.trim()).filter(Boolean)
    if (lines.length >= 12) {
      const uniq = new Set(lines)
      const uniqRatio = uniq.size / lines.length
      if (uniqRatio < 0.45) {
        return { bad: true, reason: `low-unique-lines(${uniq.size}/${lines.length})` }
      }
    }
    return { bad: false }
  }

  /**
   * 动态检测并截断大模型输出末尾的连续复读（幻觉）
   * 使用 n-gram 方式动态检测连续重复的块
   */
  private sanitizeOcrOutput(text: string): string {
    const N = 20 // 使用 20-gram 检测块
    if (text.length <= N * 3) return text

    const seen = new Map<string, number[]>()

    // 收集所有 20-gram 的出现位置
    for (let i = 0; i <= text.length - N; i++) {
      const gram = text.substring(i, i + N)
      let arr = seen.get(gram)
      if (!arr) {
        arr = []
        seen.set(gram, arr)
      }
      arr.push(i)
    }

    const isRepetitive = new Array(text.length).fill(false)
    let hasRepetitive = false

    // 标记密集出现的重复块
    for (const positions of seen.values()) {
      if (positions.length >= 4) {
        // 出现次数大于等于4次（包含最初的一次，共循环至少3次）
        for (let i = 0; i <= positions.length - 4; i++) {
          let valid = true
          for (let j = i; j < i + 3; j++) {
            if (positions[j + 1] - positions[j] > 200) {
              // 连续出现的间距需要小于200
              valid = false
              break
            }
          }
          if (valid) {
            hasRepetitive = true
            for (let j = i; j < i + 4; j++) {
              const pos = positions[j]
              for (let k = 0; k < N; k++) {
                isRepetitive[pos + k] = true
              }
            }
          }
        }
      }
    }

    if (!hasRepetitive) return text

    const W = 50 // 滑动窗口大小
    let hallucinationStart = text.length

    // 确认尾部是否存在明显的幻觉（防误伤中间偶然的复读）
    let tail100Count = 0
    const tail100Start = Math.max(0, text.length - 100)
    for (let i = tail100Start; i < text.length; i++) {
      if (isRepetitive[i]) tail100Count++
    }
    if (tail100Count / (text.length - tail100Start) < 0.3) {
      return text
    }

    // 从尾部向前扫描，寻找幻觉连续出现的最早起点
    for (let i = text.length - W; i >= 0; i -= 10) {
      let count = 0
      for (let j = i; j < i + W; j++) {
        if (isRepetitive[j]) count++
      }
      if (count / W > 0.3) {
        hallucinationStart = i
      } else {
        break // 脱离幻觉区域
      }
    }

    if (hallucinationStart < text.length) {
      const prefix = text.substring(0, hallucinationStart)
      const lastNewline = prefix.lastIndexOf('\n')
      // 如果切断处距离最后一次换行很近，按换行符整齐截断
      if (lastNewline !== -1 && hallucinationStart - lastNewline < 100) {
        return text.substring(0, lastNewline).trim()
      }
      return prefix.trim()
    }

    return text
  }

  private async processImageViaServer(
    projectId: string,
    documentId: string,
    imagePath: string,
    prompt: string,
    settings: Settings
  ): Promise<string> {
    if (!this.serverPort) {
      throw new Error('OCR server 端口未初始化')
    }
    const timeoutMs = (settings.ocrTimeout || 300) * 1000
    const safeTemperature = Math.max(0.1, settings.ocrTemperature ?? 0.1)
    const safeRepeatPenalty = Math.min(Math.max(settings.ocrRepeatPenalty ?? 1.0, 1.0), 1.1)
    const safePredictTokens = -1 // 移除硬编码长度限制，生成直到EOS或上下文限制
    if ((settings.ocrRepeatPenalty ?? 1.0) !== safeRepeatPenalty) {
      this.emitProcessLog(
        projectId,
        documentId,
        'warn',
        `OCR参数已安全钳制: repeat_penalty ${settings.ocrRepeatPenalty} -> ${safeRepeatPenalty}`
      )
    }
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const imageStat = statSync(imagePath)
      const base64Image = this.toBase64(imagePath)
      const promptHash = this.shortHash(prompt)
      this.emitProcessLog(
        projectId,
        documentId,
        'info',
        `OCR请求准备: image=${basename(imagePath)} size=${(imageStat.size / 1024).toFixed(1)}KB base64=${base64Image.length}B promptHash=${promptHash} promptPreview="${this.previewForLog(prompt, 160)}"`
      )

      const sendRequest = async (
        promptText: string,
        overrides?: {
          temperature?: number
          repeatPenalty?: number
          cachePrompt?: boolean
          seed?: number
        }
      ): Promise<Response> => {
        const multimodalPrompt = `<__media__>\n${promptText}`
        const requestBody = {
          temperature: overrides?.temperature ?? safeTemperature,
          repeat_penalty: overrides?.repeatPenalty ?? safeRepeatPenalty,
          stream: false,
          cache_prompt: overrides?.cachePrompt ?? (settings.ocrCachePrompt ?? false),
          seed: overrides?.seed,
          n_predict: safePredictTokens,
          prompt: {
            prompt_string: multimodalPrompt,
            multimodal_data: [base64Image]
          }
        }
        this.emitProcessLog(
          projectId,
          documentId,
          'info',
          `OCR请求发送: temp=${requestBody.temperature} rp=${requestBody.repeat_penalty} cache=${requestBody.cache_prompt} seed=${requestBody.seed ?? -1} promptHash=${this.shortHash(promptText)}`
        )
        return await fetch(`http://127.0.0.1:${this.serverPort}/completion`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(requestBody),
          signal: controller.signal
        })
      }

      const requestStartedAt = Date.now()
      let response = await sendRequest(prompt)
      this.emitProcessLog(
        projectId,
        documentId,
        'info',
        `OCR响应返回: status=${response.status} elapsed=${Date.now() - requestStartedAt}ms`
      )
      if (!response.ok) {
        let status = response.status
        let errText = await response.text()
        this.emitProcessLog(
          projectId,
          documentId,
          'warn',
          `OCR非200响应: status=${status} bodyPreview="${this.previewForLog(errText)}"`
        )
        const isParseError = (): boolean =>
          status >= 500 && (errText.includes('Failed to parse input') || errText.includes('parse input'))

        if (!isParseError()) {
          throw new Error(`server API错误: HTTP ${status} ${errText}`)
        }

        // llama-server 偶发会在序列化非完整 UTF-8 片段时抛出 parse input；
        // 通过轻度扰动采样参数与随机种子，避免重复命中同一路径。
        const sanitizedPrompt = prompt.replace(/\uFFFD/g, '').replace(/^\uFEFF/, '').trim()
        const retryProfiles = [
          {
            temperature: Math.max(settings.ocrTemperature, 0.2),
            repeatPenalty: 1.0,
            cachePrompt: false,
            seed: (Date.now() & 0x7fffffff) || 1
          },
          {
            temperature: Math.max(settings.ocrTemperature, 0.35),
            repeatPenalty: 1.0,
            cachePrompt: false,
            seed: ((Date.now() + 97) & 0x7fffffff) || 2
          }
        ]

        for (let i = 0; i < retryProfiles.length; i++) {
          this.emitProcessLog(
            projectId,
            documentId,
            'warn',
            `检测到 server parse input 异常，执行第 ${i + 1} 次重试（temp=${retryProfiles[i].temperature}, rp=${retryProfiles[i].repeatPenalty}, cache=false）`
          )
          response = await sendRequest(sanitizedPrompt, retryProfiles[i])
          status = response.status
          this.emitProcessLog(
            projectId,
            documentId,
            'warn',
            `OCR重试响应: attempt=${i + 1} status=${status}`
          )
          if (response.ok) {
            break
          }
          errText = await response.text()
          this.emitProcessLog(
            projectId,
            documentId,
            'warn',
            `OCR重试非200: attempt=${i + 1} bodyPreview="${this.previewForLog(errText)}"`
          )
          if (!isParseError()) {
            throw new Error(`server API错误: HTTP ${status} ${errText}`)
          }
        }

        if (!response.ok) {
          throw new Error(`server API错误: HTTP ${status} ${errText}`)
        }
      }

      const rawBody = await response.text()
      this.emitProcessLog(
        projectId,
        documentId,
        'info',
        `OCR响应体长度: ${rawBody.length}B bodyPreview="${this.previewForLog(rawBody)}"`
      )
      let data: any
      try {
        data = JSON.parse(rawBody)
      } catch (parseErr) {
        const parseMsg = parseErr instanceof Error ? parseErr.message : String(parseErr)
        throw new Error(`server返回JSON解析失败: ${parseMsg}; body=${this.previewForLog(rawBody)}`)
      }
      const text = this.extractContentText(data)
      if (text) {
        const sanitizedText = this.sanitizeOcrOutput(text)
        if (sanitizedText.length < text.length) {
          this.emitProcessLog(
            projectId,
            documentId,
            'warn',
            `检测到大模型复读，执行动态截断: 原长度 ${text.length}B -> 截取后 ${sanitizedText.length}B`
          )
        }
        return sanitizedText
      }
      throw new Error('server返回内容为空')
    } finally {
      clearTimeout(timeout)
    }
  }

  private async processImageViaCli(
    projectId: string,
    documentId: string,
    imagePath: string,
    prompt: string,
    settings: Settings
  ): Promise<string> {
    const llamaCppBinaryService = LlamaCppBinaryService.getInstance()
    const cliPath = llamaCppBinaryService.getBinaryPath('llama-mtmd-cli')
    if (!cliPath) {
      throw new Error('未找到 llama-mtmd-cli 可执行文件，无法执行兜底 OCR')
    }

    const modelPath = this.serverModelPath || this.resolveLocalOcrModelPath()
    const mmprojPath = this.serverMmprojPath || this.resolveLocalMmprojPath()
    if (!modelPath || !mmprojPath) {
      throw new Error('兜底 OCR 缺少主模型或 mmproj 文件')
    }

    const args = [
      '-m',
      modelPath,
      '--mmproj',
      mmprojPath,
      '--jinja',
      '--image',
      imagePath,
      '-p',
      prompt,
      '-n',
      '-1', // 移除硬编码长度限制，允许输出完整页面内容
      '--temp',
      String(Math.max(settings.ocrTemperature, 0.2)),
      '--repeat-penalty',
      '1.0',
      '--seed',
      String((Date.now() & 0x7fffffff) || 1)
    ]
    this.emitProcessLog(
      projectId,
      documentId,
      'warn',
      `执行CLI兜底: bin=${basename(cliPath)} image=${basename(imagePath)} model=${basename(modelPath)} mmproj=${basename(mmprojPath)}`
    )

    const { stdout } = await this.runCommandWithLogs(
      projectId,
      documentId,
      cliPath,
      args,
      (settings.ocrTimeout || 300) * 1000
    )

    const rawMarkdown = this.extractMarkdownFromLlamaOutput(stdout)
    const sanitizedMarkdown = this.sanitizeOcrOutput(rawMarkdown)
    this.emitProcessLog(
      projectId,
      documentId,
      'info',
      `CLI兜底完成: rawOut=${stdout.length}B mdOut=${sanitizedMarkdown.length}B (已截断复读=${rawMarkdown.length !== sanitizedMarkdown.length}) mdPreview="${this.previewForLog(sanitizedMarkdown)}"`
    )
    if (!sanitizedMarkdown.trim()) {
      throw new Error('llama-mtmd-cli 兜底输出为空')
    }
    return sanitizedMarkdown
  }

  private getPagedTempDir(outputPath: string, documentId: string, firstPage?: number, lastPage?: number): string {
    if (firstPage && lastPage) {
      return join(outputPath, `.docmind_pages_${documentId}_${firstPage}_${lastPage}`)
    }
    return join(outputPath, `.docmind_pages_${documentId}`)
  }

  private async convertPdfToImagesBatch(
    projectId: string,
    documentId: string,
    filePath: string,
    outputPath: string,
    firstPage: number,
    lastPage: number
  ): Promise<string[]> {
    const pagesDir = this.getPagedTempDir(outputPath, documentId, firstPage, lastPage)
    if (!existsSync(pagesDir)) {
      mkdirSync(pagesDir, { recursive: true })
    }

    const settings = SettingsService.getInstance().getSettings()
    const renderDpi = settings.ocrRenderDpi || 300

    const gs = this.getGhostscriptCommand()
    const outPattern = join(pagesDir, 'page_%04d.png')
    this.emitProcessLog(
      projectId,
      documentId,
      'info',
      `开始渲染批次页码 ${firstPage}-${lastPage}（Ghostscript，DPI=${renderDpi}，超时=${Math.floor(OCRService.PDF_RENDER_TIMEOUT_MS / 1000)}s）`
    )
    await this.runCommandWithLogs(
      projectId,
      documentId,
      gs,
      [
        '-q',
        '-dSAFER',
        '-dBATCH',
        '-dNOPAUSE',
        `-dFirstPage=${firstPage}`,
        `-dLastPage=${lastPage}`,
        '-sDEVICE=png16m',
        `-r${renderDpi}`,
        '-dTextAlphaBits=4',
        '-dGraphicsAlphaBits=4',
        `-sOutputFile=${outPattern}`,
        filePath
      ],
      OCRService.PDF_RENDER_TIMEOUT_MS
    )
    const pagePaths = readdirSync(pagesDir)
      .filter((name) => name.endsWith('.png'))
      .sort()
      .map((name) => join(pagesDir, name))
    if (!Array.isArray(pagePaths) || pagePaths.length === 0) {
      throw new Error(`PDF批次渲染失败：页码 ${firstPage}-${lastPage} 未生成可处理图片`)
    }
    return pagePaths
  }

  private cleanupPagedTempDir(outputPath: string, documentId: string, firstPage?: number, lastPage?: number): void {
    const pagesDir = this.getPagedTempDir(outputPath, documentId, firstPage, lastPage)
    if (existsSync(pagesDir)) {
      rmSync(pagesDir, { recursive: true, force: true })
    }
  }

  private async validatePdfFile(projectId: string, documentId: string, filePath: string): Promise<number> {
    const fileStats = statSync(filePath)
    const maxFileSizeBytes = 300 * 1024 * 1024
    if (fileStats.size >= maxFileSizeBytes) {
      throw new Error('PDF文件大小超过300MB限制')
    }

    const gs = this.getGhostscriptCommand()
    const escapedFilePath = filePath.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
    const { stdout } = await this.runCommandWithLogs(
      projectId,
      documentId,
      gs,
      [
        '-q',
        '-dNODISPLAY',
        '-dNOSAFER',
        '-c',
        `(${escapedFilePath}) (r) file runpdfbegin pdfpagecount = quit`
      ],
      30 * 1000
    )
    const matched = stdout.match(/(\d+)\s*$/m)
    if (!matched) {
      throw new Error('无法读取PDF页数（Ghostscript未返回页数）')
    }
    const pageCount = parseInt(matched[1], 10)
    if (!Number.isFinite(pageCount) || pageCount <= 0) {
      throw new Error('PDF页数无效')
    }
    if (pageCount >= 1000) {
      throw new Error('PDF页数超过1000页限制')
    }
    this.emitProcessLog(projectId, documentId, 'info', `PDF校验通过：大小 ${(fileStats.size / 1024 / 1024).toFixed(2)}MB，页数 ${pageCount}`)
    return pageCount
  }

  public static getInstance(): OCRService {
    if (!OCRService.instance) {
      OCRService.instance = new OCRService()
    }
    return OCRService.instance
  }

  /**
   * 获取OCR处理进度
   */
  public getProgress(): { total: number; processed: number; current: string } {
    return this.progress
  }

  /**
   * 检查OCR服务状态
   */
  public async checkStatus(): Promise<{ available: boolean; mode: string; model?: string }> {
    const llamaCppBinaryService = LlamaCppBinaryService.getInstance()
    const status = await llamaCppBinaryService.getStatus()
    const modelPath = this.resolveLocalOcrModelPath()
    if (status.installed && modelPath) {
      return {
        available: true,
        mode: 'local',
        model: basename(modelPath)
      }
    }
    return {
      available: false,
      mode: 'none'
    }
  }

  /**
   * 处理单个文档（OCR识别）
   */
  public async processDocument(
    projectId: string,
    documentId: string,
    filePath: string,
    outputDir?: string
  ): Promise<OCRResult> {
    log.info(`Processing document: ${filePath}`)
    this.emitProcessLog(projectId, documentId, 'info', `开始处理文件: ${basename(filePath)}`)

    const projectDir = ProjectService.getInstance().getProjectDir(projectId)
    const docsDir = join(projectDir, 'documents')
    let outputPath = outputDir || ''
    if (projectId !== 'pure_ocr') {
      outputPath = outputDir || docsDir
    } else if (!outputPath) {
      throw new Error('输出目录未指定')
    }

    if (!existsSync(outputPath)) {
      mkdirSync(outputPath, { recursive: true })
    }

    const fileName = basename(filePath)
    const fileExt = extname(filePath).toLowerCase()
    const officeExts = ['.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx']
    const textExts = ['.txt', '.md', '.csv', '.json', '.xml', '.log']
    const htmlExts = ['.html', '.htm']

    try {
      // 根据文件类型选择处理方式
      if (['.pdf'].includes(fileExt)) {
        this.emitProcessLog(projectId, documentId, 'info', '检测到PDF文件，进入PDF OCR流程')
        return await this.processPDF(projectId, documentId, filePath, outputPath)
      } else if (['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'].includes(fileExt)) {
        this.emitProcessLog(projectId, documentId, 'info', '检测到图片文件，进入图片OCR流程')
        return await this.processImage(projectId, documentId, filePath, outputPath)
      } else if (officeExts.includes(fileExt)) {
        this.emitProcessLog(projectId, documentId, 'info', `检测到Office文件(${fileExt})，将转换为图片后进行OCR`)
        return await this.processOffice(projectId, documentId, filePath, outputPath)
      } else if (htmlExts.includes(fileExt)) {
        this.emitProcessLog(projectId, documentId, 'info', '检测到HTML文件，将按高度分页并转换为图片后进行OCR')
        return await this.processHtml(projectId, documentId, filePath, outputPath)
      } else if (textExts.includes(fileExt)) {
        this.emitProcessLog(projectId, documentId, 'info', `检测到纯文本文件(${fileExt})，直接读取文本提取内容`)
        return await this.processText(projectId, documentId, filePath, outputPath)
      } else {
        // 对于其他文件，尝试直接复制并生成简单的Markdown说明
        this.emitProcessLog(projectId, documentId, 'info', `未知格式(${fileExt})，仅保存文件不做OCR或内容提取`)
        const destPath = join(outputPath, fileName)
        if (filePath !== destPath) {
          copyFileSync(filePath, destPath)
        }

        return {
          success: true,
          markdown: `# ${fileName}\n\n文件已保存: ${fileName}`
        }
      }
    } catch (error) {
      log.error(`Failed to process document: ${error}`)
      this.emitProcessLog(projectId, documentId, 'error', `处理失败: ${error instanceof Error ? error.message : 'Unknown error'}`)
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  }

  /**
   * 处理PDF文档
   */
  private async processPDF(
    projectId: string,
    documentId: string,
    filePath: string,
    outputPath: string
  ): Promise<OCRResult> {
    const pageCount = await this.validatePdfFile(projectId, documentId, filePath)
    return await this.processPDFLocal(projectId, documentId, filePath, outputPath, pageCount)
  }

  /**
   * 本地处理PDF — 智能解析模式
   * 优先提取 PDF 原生文本，仅对扫描页/乱码页/含图片页兜底 OCR
   */
  private async processPDFLocal(
    projectId: string,
    documentId: string,
    filePath: string,
    outputPath: string,
    pageCount: number
  ): Promise<OCRResult> {
    log.info('Processing PDF locally with smart extraction (like liteparse)...')
    this.emitProcessLog(projectId, documentId, 'info', '智能解析模式：提取 PDF 原生文本，对扫描页和图片自动兜底 OCR')

    const settings = SettingsService.getInstance().getSettings()

    if (this.abortedDocuments.has(documentId)) {
      this.abortedDocuments.delete(documentId)
      throw new Error('用户已停止处理')
    }

    const pdfjs = await this.getPdfjs()
    const pdfData = new Uint8Array(readFileSync(filePath))
    const loadingTask = pdfjs.getDocument({
      data: pdfData,
      useSystemFonts: true,
      disableFontFace: false
    })
    const pdfDoc = await loadingTask.promise

    const fileName = basename(filePath, extname(filePath))
    const outputFile = join(outputPath, `${fileName}.md`)

    this.progress.total = pageCount
    this.progress.processed = 0
    this.progress.current = '分析PDF页面...'

    const pageMarkdown: string[] = []
    let successPages = 0
    let failedPages = 0
    const persistMarkdown = () => {
      const currentMarkdown = pageMarkdown.join('\n\n---\n\n')
      writeFileSync(outputFile, currentMarkdown, 'utf-8')
    }
    persistMarkdown()

    let isServerStarted = false
    const startOcrServerIfNeeded = async () => {
      if (isServerStarted) return
      const llamaCppBinaryService = LlamaCppBinaryService.getInstance()
      const binaryStatus = await llamaCppBinaryService.ensureInstalled()
      if (binaryStatus.error || !binaryStatus.installed) {
        throw new Error(binaryStatus.error || 'llama.cpp 二进制未就绪')
      }

      const localModelPath = this.resolveLocalOcrModelPath()
      const mmprojPath = this.resolveLocalMmprojPath()
      if (!localModelPath) throw new Error('未找到本地 PaddleOCR-VL GGUF 主模型')
      if (!mmprojPath) throw new Error('未找到 PaddleOCR-VL 的视觉模块 (mmproj-*.gguf)，多模态识别必须依赖此文件')

      this.emitProcessLog(projectId, documentId, 'info', `OCR主模型路径: ${localModelPath}`)
      this.emitProcessLog(projectId, documentId, 'info', `视觉模块路径: ${mmprojPath}`)
      this.emitProcessLog(projectId, documentId, 'info', 'OCR执行模式: llama-server (常驻)')
      await this.ensureLlamaServer(projectId, documentId, localModelPath, mmprojPath)
      isServerStarted = true
    }

    try {
      for (let pageNo = 1; pageNo <= pageCount; pageNo++) {
        if (this.abortedDocuments.has(documentId)) {
          this.abortedDocuments.delete(documentId)
          throw new Error('用户已停止处理')
        }

        this.progress.current = `第 ${pageNo}/${pageCount} 页`
        this.progress.processed = pageNo
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('document:progress', { documentId, progress: pageNo, total: pageCount })
        }

        try {
          const page = await pdfDoc.getPage(pageNo)
          const extracted = await this.extractTextFromPdfPage(page)

          const needsOcr = extracted.textLength < 100 || extracted.isGarbled || extracted.hasImages

          if (!needsOcr) {
            this.emitProcessLog(projectId, documentId, 'info', `第 ${pageNo}/${pageCount} 页直接提取原生文本`)
            pageMarkdown.push(`## 第 ${pageNo} 页\n\n${extracted.text}`)
            successPages++
            continue
          }

          // 需要 OCR 的页
          this.emitProcessLog(projectId, documentId, 'info', `第 ${pageNo}/${pageCount} 页需要 OCR (少字/乱码/含图片)`)
          await startOcrServerIfNeeded()

          const pageImages = await this.convertPdfToImagesBatch(
            projectId, documentId, filePath, outputPath, pageNo, pageNo
          )

          if (pageImages.length > 0) {
            const imagePath = pageImages[0]
            const pageMd = await this.processImageViaServer(projectId, documentId, imagePath, OCRService.OCR_PROMPT, settings)
            if (!pageMd.trim()) throw new Error(`第 ${pageNo} 页 OCR 输出为空`)
            pageMarkdown.push(`## 第 ${pageNo} 页\n\n${pageMd}`)
            successPages++
          }

          this.cleanupPagedTempDir(outputPath, documentId, pageNo, pageNo)

        } catch (pageError) {
          const reason = pageError instanceof Error ? pageError.message : 'Unknown error'
          failedPages += 1
          this.emitProcessLog(projectId, documentId, 'error', `第 ${pageNo}/${pageCount} 页识别失败，已跳过并继续: ${reason}`)
        } finally {
          this.progress.processed = pageNo
          persistMarkdown()
        }
      }

      const markdown = pageMarkdown.join('\n\n---\n\n')
      writeFileSync(outputFile, markdown, 'utf-8')
      this.emitProcessLog(projectId, documentId, 'info', `解析结束：成功 ${successPages} 页，失败 ${failedPages} 页，输出文件: ${basename(outputFile)}`)

      if (successPages === 0) {
        return { success: false, markdown, error: '全部页面识别失败' }
      }

      if (projectId !== 'pure_ocr') {
        await this.indexDocumentContent(projectId, documentId, fileName, markdown)
      }

      return { success: true, markdown }
    } catch (error) {
      log.error('Local Extraction failed:', error)
      this.emitProcessLog(projectId, documentId, 'error', `本地解析失败: ${error instanceof Error ? error.message : 'Unknown error'}`)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    } finally {
      if (isServerStarted) {
        this.scheduleServerShutdown(projectId, documentId)
      }
      try {
        await pdfDoc.destroy()
      } catch (e) {
        // ignore
      }
    }
  }

  private extractMarkdownFromLlamaOutput(stdout: string): string {
    const rawLines = stdout
      .replace(/\r/g, '\n')
      .split('\n')
      .map((line) => line.trimEnd())

    const filtered = rawLines.filter((line) => {
      const text = line.trim()
      if (!text) return false
      if (text === '>') return false
      if (text.startsWith('Loading model')) return false
      if (text.startsWith('build')) return false
      if (text.startsWith('model')) return false
      if (text.startsWith('modalities')) return false
      if (text.startsWith('available commands')) return false
      if (text.startsWith('/exit')) return false
      if (text.startsWith('/regen')) return false
      if (text.startsWith('/clear')) return false
      if (text.startsWith('/read')) return false
      if (text.startsWith('Loaded media from')) return false
      if (text.startsWith('[ Prompt:')) return false
      if (text.startsWith('[Start thinking]')) return false
      if (text.startsWith('Exiting...')) return false
      if (text.startsWith('ggml_')) return false
      if (text.startsWith('llama_')) return false
      if (text.startsWith('▄▄') || text.startsWith('██')) return false
      if (text.startsWith('▀')) return false
      if (text.startsWith('>')) return false
      if (text.includes('You are an OCR engine')) return false
      if (text === 'OCR') return false
      return true
    })

    return filtered.join('\n').trim()
  }

  private getSofficeCommand(): string {
    const settings = SettingsService.getInstance().getSettings()
    const customPath = settings.officePath

    const candidates = [
      customPath,
      process.env.DOCMIND_SOFFICE_PATH,
      '/Applications/LibreOffice.app/Contents/MacOS/soffice',
      'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
      'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
      'soffice'
    ].filter((item): item is string => Boolean(item && item.trim()))

    for (const candidate of candidates) {
      try {
        if (candidate === 'soffice') {
          return candidate
        }
        if (existsSync(candidate)) {
          const stats = statSync(candidate)
          if (stats.isDirectory()) {
            // 如果误将目录配置为 officePath，尝试推断实际可执行文件
            const macAppPath = join(candidate, 'LibreOffice.app', 'Contents', 'MacOS', 'soffice')
            if (existsSync(macAppPath)) return macAppPath
            const macContentsPath = join(candidate, 'Contents', 'MacOS', 'soffice')
            if (existsSync(macContentsPath)) return macContentsPath
            const winPath = join(candidate, 'program', 'soffice.exe')
            if (existsSync(winPath)) return winPath
            const winPortablePath = join(candidate, 'App', 'libreoffice', 'program', 'soffice.exe')
            if (existsSync(winPortablePath)) return winPortablePath
          }
          return candidate
        }
      } catch {
        // ignore
      }
    }
    return 'soffice'
  }

  private async processOffice(
    projectId: string,
    documentId: string,
    filePath: string,
    outputPath: string
  ): Promise<OCRResult> {
    const soffice = this.getSofficeCommand()
    const tempDir = this.getPagedTempDir(outputPath, documentId) + '_office'
    if (!existsSync(tempDir)) {
      mkdirSync(tempDir, { recursive: true })
    }

    try {
      this.emitProcessLog(projectId, documentId, 'info', '调用 LibreOffice 将 Office 文档转为 PDF... (若结果大面积丢失或大模型出现幻觉，请确保系统中已安装相应的办公中文字体)')
      await this.runCommandWithLogs(
        projectId,
        documentId,
        soffice,
        [
          '--headless',
          '--convert-to',
          'pdf:writer_pdf_Export:{"ReduceImageResolution":false,"MaxImageResolution":1200,"Quality":100}',
          '--outdir',
          tempDir,
          filePath
        ],
        60 * 1000 * 5
      )

      const fileName = basename(filePath, extname(filePath))
      let pdfPath = join(tempDir, `${fileName}.pdf`)
      if (!existsSync(pdfPath)) {
        const files = readdirSync(tempDir).filter(f => f.toLowerCase().endsWith('.pdf'))
        if (files.length === 0) {
          throw new Error('Office 转换 PDF 失败，未找到生成的 PDF 文件。请确保已安装 LibreOffice。')
        }
        pdfPath = join(tempDir, files[0])
      }

      return await this.processPDF(projectId, documentId, pdfPath, outputPath)
    } finally {
      if (existsSync(tempDir)) {
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  }

  private async processHtml(
    projectId: string,
    documentId: string,
    filePath: string,
    outputPath: string
  ): Promise<OCRResult> {
    const tempDir = this.getPagedTempDir(outputPath, documentId) + '_html'
    if (!existsSync(tempDir)) {
      mkdirSync(tempDir, { recursive: true })
    }

    try {
      this.emitProcessLog(projectId, documentId, 'info', '将 HTML 按照指定高度分页转换为 PDF...')
      const pdfPath = join(tempDir, 'temp.pdf')

      await new Promise<void>((resolve, reject) => {
        let settled = false
        let win: BrowserWindow | null = new BrowserWindow({
          show: false,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true
          }
        })

        const finish = (err?: Error) => {
          if (settled) return
          settled = true
          if (err) {
            reject(err)
          } else {
            resolve()
          }
          if (win) {
            win.close()
            win = null
          }
        }

        win.webContents.on('did-finish-load', async () => {
          try {
            if (!win) return finish(new Error('Window destroyed'))
            const pdfBuffer = await win.webContents.printToPDF({
              printBackground: true,
              pageSize: 'A4'
            })
            writeFileSync(pdfPath, pdfBuffer)
            finish()
          } catch (e) {
            finish(e instanceof Error ? e : new Error('HTML 转 PDF 失败'))
          }
        })

        win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
          finish(new Error(`HTML加载失败: ${errorDescription} (${errorCode})`))
        })

        win.loadFile(filePath).catch((e) => {
          finish(e instanceof Error ? e : new Error('HTML 文件加载失败'))
        })
      })

      return await this.processPDF(projectId, documentId, pdfPath, outputPath)
    } finally {
      if (existsSync(tempDir)) {
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  }

  private async processText(
    projectId: string,
    documentId: string,
    filePath: string,
    outputPath: string
  ): Promise<OCRResult> {
    try {
      this.emitProcessLog(projectId, documentId, 'info', '读取纯文本内容...')
      const content = readFileSync(filePath, 'utf-8')
      const fileName = basename(filePath, extname(filePath))
      const markdownPath = join(outputPath, `${fileName}.md`)

      const fileExt = extname(filePath).toLowerCase()
      let markdown = content

      if (fileExt === '.json') {
        markdown = `\`\`\`json\n${content}\n\`\`\``
      } else if (fileExt === '.csv') {
        markdown = `\`\`\`csv\n${content}\n\`\`\``
      } else if (fileExt !== '.md' && fileExt !== '.txt') {
        markdown = `\`\`\`\n${content}\n\`\`\``
      }

      writeFileSync(markdownPath, markdown, 'utf-8')
      if (projectId !== 'pure_ocr') {
        await this.indexDocumentContent(projectId, documentId, fileName, markdown)
      }

      this.emitProcessLog(projectId, documentId, 'info', '纯文本处理完成')
      return {
        success: true,
        markdown
      }
    } catch (error) {
      log.error('Text processing failed:', error)
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  }

  /**
   * 处理图片
   */
  private async processImage(
    projectId: string,
    documentId: string,
    filePath: string,
    outputPath: string
  ): Promise<OCRResult> {
    try {
      const markdown = await this.runLocalImageOcr(projectId, documentId, filePath)
      const fileName = basename(filePath, extname(filePath))
      const markdownPath = join(outputPath, `${fileName}.md`)
      writeFileSync(markdownPath, markdown, 'utf-8')
      if (projectId !== 'pure_ocr') {
        await this.indexDocumentContent(projectId, documentId, fileName, markdown)
      }
      return {
        success: true,
        markdown
      }
    } catch (error) {
      log.error('Image OCR failed:', error)
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  }

  private async runLocalImageOcr(
    projectId: string,
    documentId: string,
    imagePath: string
  ): Promise<string> {
    if (this.abortedDocuments.has(documentId)) {
      this.abortedDocuments.delete(documentId)
      throw new Error('用户已停止处理')
    }

    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('document:progress', { documentId, progress: 0, total: 1 })
    }

    const llamaCppBinaryService = LlamaCppBinaryService.getInstance()
    const binaryStatus = await llamaCppBinaryService.ensureInstalled()
    if (binaryStatus.error || !binaryStatus.installed) {
      throw new Error(binaryStatus.error || 'llama.cpp 二进制未就绪')
    }

    const localModelPath = this.resolveLocalOcrModelPath()
    const mmprojPath = this.resolveLocalMmprojPath()
    if (!localModelPath) {
      throw new Error('未找到本地 PaddleOCR-VL GGUF 主模型')
    }
    if (!mmprojPath) {
      throw new Error('未找到 PaddleOCR-VL 的视觉模块 (mmproj-*.gguf)')
    }

    const settings = SettingsService.getInstance().getSettings()
    await this.ensureLlamaServer(projectId, documentId, localModelPath, mmprojPath)

    if (this.abortedDocuments.has(documentId)) {
      this.abortedDocuments.delete(documentId)
      throw new Error('用户已停止处理')
    }

    try {
      const markdown = await this.processImageViaServer(projectId, documentId, imagePath, OCRService.OCR_PROMPT, settings)
      if (!markdown.trim()) {
        throw new Error('图片OCR输出为空')
      }
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send('document:progress', { documentId, progress: 1, total: 1 })
      }

      return markdown
    } finally {
      this.scheduleServerShutdown(projectId, documentId)
    }
  }


  /**
   * 索引文档内容用于向量搜索
   */
  private async indexDocumentContent(
    projectId: string,
    documentId: string,
    documentName: string,
    content: string
  ): Promise<void> {
    try {
      const embeddingService = EmbeddingService.getInstance()
      await embeddingService.indexDocument(projectId, documentId, documentName, content)
      log.info(`Indexed document: ${documentName}`)
    } catch (error) {
      log.error('Failed to index document:', error)
    }
  }

  /**
   * 解析单个文件（兼容旧API）
   */
  public async parse(filePath: string, outputDir?: string): Promise<OCRResult> {
    const projectId = 'default'
    const documentId = uuidv4()

    return this.processDocument(projectId, documentId, filePath, outputDir)
  }

  /**
   * 批量解析文件
   */
  public async parseBatch(filePaths: string[], outputDir?: string): Promise<OCRResult[]> {
    const results: OCRResult[] = []

    for (const filePath of filePaths) {
      const result = await this.parse(filePath, outputDir)
      results.push(result)
    }

    return results
  }
}

export { OCRService }
