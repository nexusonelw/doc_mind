import { app } from 'electron'
import { join } from 'path'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync
} from 'fs'
import { cpus } from 'os'
import { spawn } from 'child_process'
import log from 'electron-log/main'

interface CommandResult {
  stdout: string
  stderr: string
}

export interface LlamaCppBinaryStatus {
  installed: boolean
  installing: boolean
  installRoot: string
  sourceDir: string
  buildDir: string
  binDir: string
  binaries: Record<string, string>
  commit?: string
  builtAt?: string
  error?: string
}

interface LlamaCppBinaryMetadata {
  commit?: string
  builtAt?: string
  binaries: Record<string, string>
}

class LlamaCppBinaryService {
  private static instance: LlamaCppBinaryService
  private readonly installRoot: string
  private readonly sourceDir: string
  private readonly buildDir: string
  private readonly binDir: string
  private readonly metadataPath: string
  private readonly repoUrl = 'https://github.com/ggml-org/llama.cpp.git'
  private readonly binaryCandidates = [
    'llama-cli',
    'llama-embedding',
    'llama-server',
    'llama-mtmd-cli',
    'llama-llava-cli',
    'llama-minicpmv-cli'
  ]
  private installing = false
  private installTask: Promise<LlamaCppBinaryStatus> | null = null

  private constructor() {
    const defaultRoot = app.isPackaged
      ? join(app.getPath('userData'), 'runtime', 'llama.cpp')
      : join(app.getAppPath(), 'runtime', 'llama.cpp')

    this.installRoot = process.env.DOCMIND_LLAMA_CPP_DIR?.trim() || defaultRoot
    this.sourceDir = join(this.installRoot, 'source')
    this.buildDir = join(this.installRoot, 'build')
    this.binDir = join(this.installRoot, 'bin')
    this.metadataPath = join(this.installRoot, 'metadata.json')
  }

  public static getInstance(): LlamaCppBinaryService {
    if (!LlamaCppBinaryService.instance) {
      LlamaCppBinaryService.instance = new LlamaCppBinaryService()
    }
    return LlamaCppBinaryService.instance
  }

  public getInstallRoot(): string {
    return this.installRoot
  }

  public async getStatus(): Promise<LlamaCppBinaryStatus> {
    const metadata = this.readMetadata()
    const binaries: Record<string, string> = {}

    for (const name of this.binaryCandidates) {
      const path = join(this.binDir, this.resolveBinaryFilename(name))
      if (existsSync(path)) {
        binaries[name] = path
      }
    }

    return {
      installed: this.hasRequiredBinaries(binaries),
      installing: this.installing,
      installRoot: this.installRoot,
      sourceDir: this.sourceDir,
      buildDir: this.buildDir,
      binDir: this.binDir,
      binaries,
      commit: metadata?.commit,
      builtAt: metadata?.builtAt
    }
  }

  public getBinaryPath(name: string): string | null {
    const path = join(this.binDir, this.resolveBinaryFilename(name))
    if (!existsSync(path)) {
      return null
    }
    return path
  }

  public async ensureInstalled(forceRebuild = false): Promise<LlamaCppBinaryStatus> {
    if (this.installTask) {
      return this.installTask
    }

    this.installTask = this.installInternal(forceRebuild)
      .finally(() => {
        this.installTask = null
      })
    return this.installTask
  }

  private async installInternal(forceRebuild: boolean): Promise<LlamaCppBinaryStatus> {
    this.installing = true
    this.logInfo(`开始准备 llama.cpp 二进制，目标目录: ${this.installRoot}`)
    try {
      this.ensureDirs()
      await this.ensureToolchain()
      await this.ensureSource(forceRebuild)
      await this.configureBuild()
      await this.buildBinaries()
      const installed = this.collectBinaries()
      if (!this.hasRequiredBinaries(installed)) {
        throw new Error('构建完成但未找到 OCR 所需二进制（llama-cli / llama-mtmd-cli），可执行文件收集失败')
      }
      const commit = await this.getSourceCommit()
      const builtAt = new Date().toISOString()
      this.writeMetadata({
        commit,
        builtAt,
        binaries: installed
      })
      this.logInfo(`llama.cpp 二进制就绪，已安装 ${Object.keys(installed).length} 个可执行文件`)
      return {
        installed: true,
        installing: false,
        installRoot: this.installRoot,
        sourceDir: this.sourceDir,
        buildDir: this.buildDir,
        binDir: this.binDir,
        binaries: installed,
        commit,
        builtAt
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logError(`llama.cpp 安装失败: ${message}`)
      const current = await this.getStatus()
      return {
        ...current,
        installing: false,
        error: message
      }
    } finally {
      this.installing = false
    }
  }

  private ensureDirs(): void {
    if (!existsSync(this.installRoot)) {
      mkdirSync(this.installRoot, { recursive: true })
    }
    if (!existsSync(this.binDir)) {
      mkdirSync(this.binDir, { recursive: true })
    }
  }

  private async ensureToolchain(): Promise<void> {
    await this.runCommand('git', ['--version'])
    await this.runCommand('cmake', ['--version'])
  }

  private async ensureSource(forceRebuild: boolean): Promise<void> {
    if (!existsSync(join(this.sourceDir, '.git'))) {
      this.logInfo('未检测到 llama.cpp 源码，开始克隆仓库')
      await this.runCommand('git', ['clone', '--depth', '1', this.repoUrl, this.sourceDir], this.installRoot)
      return
    }

    if (forceRebuild) {
      this.logInfo('已存在 llama.cpp 源码，执行强制更新')
      await this.runCommand('git', ['-C', this.sourceDir, 'fetch', '--depth', '1', 'origin', 'master'])
      await this.runCommand('git', ['-C', this.sourceDir, 'pull', '--ff-only'])
      return
    }

    this.logInfo('已存在 llama.cpp 源码，尝试 fast-forward 更新')
    try {
      await this.runCommand('git', ['-C', this.sourceDir, 'pull', '--ff-only'])
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logWarn(`源码更新失败，继续使用当前版本: ${message}`)
    }
  }

  private async configureBuild(): Promise<void> {
    this.logInfo('开始配置 llama.cpp 构建参数')
    await this.runCommand(
      'cmake',
      [
        '-S',
        this.sourceDir,
        '-B',
        this.buildDir,
        '-DCMAKE_BUILD_TYPE=Release',
        '-DLLAMA_BUILD_EXAMPLES=ON',
        '-DLLAMA_BUILD_SERVER=ON'
      ]
    )
  }

  private async buildBinaries(): Promise<void> {
    const cpuCount = Math.max(2, cpus().length)
    this.logInfo(`开始编译 llama.cpp（并行线程: ${cpuCount}）`)
    await this.runCommand('cmake', ['--build', this.buildDir, '--config', 'Release', '-j', String(cpuCount)])
  }

  private collectBinaries(): Record<string, string> {
    const installed: Record<string, string> = {}
    for (const name of this.binaryCandidates) {
      const sourcePath = this.findBuiltBinary(name)
      if (!sourcePath) {
        continue
      }
      const targetPath = join(this.binDir, this.resolveBinaryFilename(name))
      copyFileSync(sourcePath, targetPath)
      try {
        chmodSync(targetPath, 0o755)
      } catch {
        // ignore chmod failures on unsupported environments
      }
      installed[name] = targetPath
      this.logInfo(`已安装二进制: ${name} -> ${targetPath}`)
    }
    return installed
  }

  private hasRequiredBinaries(binaries: Record<string, string>): boolean {
    return Boolean(binaries['llama-cli'] && binaries['llama-mtmd-cli'])
  }

  private findBuiltBinary(name: string): string | null {
    const filename = this.resolveBinaryFilename(name)
    const candidates = [
      join(this.buildDir, 'bin', filename),
      join(this.buildDir, 'bin', 'Release', filename),
      join(this.buildDir, filename)
    ]
    for (const path of candidates) {
      if (existsSync(path)) {
        return path
      }
    }
    return null
  }

  private resolveBinaryFilename(name: string): string {
    return process.platform === 'win32' ? `${name}.exe` : name
  }

  private async getSourceCommit(): Promise<string | undefined> {
    try {
      const result = await this.runCommand('git', ['-C', this.sourceDir, 'rev-parse', 'HEAD'])
      return result.stdout.trim() || undefined
    } catch {
      return undefined
    }
  }

  private readMetadata(): LlamaCppBinaryMetadata | null {
    if (!existsSync(this.metadataPath)) {
      return null
    }
    try {
      const content = readFileSync(this.metadataPath, 'utf-8')
      return JSON.parse(content) as LlamaCppBinaryMetadata
    } catch {
      return null
    }
  }

  private writeMetadata(metadata: LlamaCppBinaryMetadata): void {
    writeFileSync(this.metadataPath, JSON.stringify(metadata, null, 2), 'utf-8')
  }

  private async runCommand(
    command: string,
    args: string[],
    cwd?: string
  ): Promise<CommandResult> {
    this.logInfo(`执行命令: ${command} ${args.join(' ')}`)
    return await new Promise<CommandResult>((resolve, reject) => {
      const child = spawn(command, args, {
        cwd,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf-8')
        stdout += text
        this.logInfo(text.trimEnd())
      })
      child.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf-8')
        stderr += text
        this.logWarn(text.trimEnd())
      })
      child.on('error', (error) => {
        reject(error)
      })
      child.on('close', (code) => {
        if (code === 0) {
          resolve({ stdout, stderr })
          return
        }
        const detail = [
          `命令失败: ${command} ${args.join(' ')}`,
          `exitCode=${code}`,
          '----- stdout -----',
          stdout || '<empty>',
          '----- stderr -----',
          stderr || '<empty>'
        ].join('\n')
        reject(new Error(detail))
      })
    })
  }

  private logInfo(message: string): void {
    if (!message) return
    log.info(`[llama.cpp] ${message}`)
  }

  private logWarn(message: string): void {
    if (!message) return
    log.warn(`[llama.cpp] ${message}`)
  }

  private logError(message: string): void {
    if (!message) return
    log.error(`[llama.cpp] ${message}`)
  }
}

export { LlamaCppBinaryService }
