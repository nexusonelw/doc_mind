import { join, dirname } from 'path'
import { existsSync, mkdirSync, createWriteStream, readFileSync, writeFileSync, rmSync, statSync } from 'fs'
import { cp } from 'fs/promises'
import { spawn } from 'child_process'
import * as https from 'https'
import * as http from 'http'
import log from 'electron-log/main'

export class LibreOfficeDownloader {
  private static readonly VERSION = '26.2.1'
  private static readonly MAX_RETRIES = 3

  private static getSofficeCacheFile(baseDir: string): string {
    return join(baseDir, 'soffice-path.txt')
  }

  private static readSavedSofficePath(baseDir: string): string | null {
    const cacheFile = this.getSofficeCacheFile(baseDir)
    if (!existsSync(cacheFile)) return null
    try {
      const saved = readFileSync(cacheFile, 'utf-8').trim()
      if (saved && existsSync(saved) && statSync(saved).isFile()) return saved
    } catch {
      // ignore broken cache
    }
    return null
  }

  private static saveSofficePath(baseDir: string, sofficePath: string): void {
    try {
      writeFileSync(this.getSofficeCacheFile(baseDir), sofficePath, 'utf-8')
    } catch (error) {
      log.warn(`Failed to persist soffice path cache: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }
  }

  private static getMacDownloadUrls(arch: string): string[] {
    const archType = arch === 'arm64' ? 'aarch64' : 'x86_64'
    const filename = `LibreOffice_${this.VERSION}_MacOS_${archType}.dmg`
    return [
      `https://download.documentfoundation.org/libreoffice/stable/${this.VERSION}/mac/${archType}/${filename}`
    ]
  }

  private static downloadFile(url: string, dest: string, onProgress: (p: number) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      let lastReport = 0
      let transferred = 0
      const startedAt = Date.now()

      const request = (currentUrl: string) => {
        const client = currentUrl.startsWith('https') ? https : http
        const req = client.get(
          currentUrl,
          {
            headers: {
              'User-Agent': 'DocMind-Downloader'
            }
          },
          (response) => {
            if ([301, 302, 303, 307, 308].includes(response.statusCode || 0) && response.headers.location) {
              const redirectUrl = new URL(response.headers.location, currentUrl).toString()
              response.resume()
              return request(redirectUrl)
            }

            if (response.statusCode !== 200) {
              response.resume()
              return reject(new Error(`Download failed with status ${response.statusCode}`))
            }

            const total = parseInt(response.headers['content-length'] || '0', 10)
            const file = createWriteStream(dest)

            response.on('data', (chunk: Buffer) => {
              transferred += chunk.length

              if (total > 0) {
                const percent = Math.round((transferred / total) * 100)
                if (percent > lastReport) {
                  lastReport = percent
                  onProgress(percent)
                }
              }

              const elapsedSec = Math.max((Date.now() - startedAt) / 1000, 1)
              if (Math.floor(elapsedSec) % 2 === 0) {
                const mbps = transferred / 1024 / 1024 / elapsedSec
                log.info(`LibreOffice downloading: ${lastReport}% at ${mbps.toFixed(2)} MB/s`)
              }
            })

            response.pipe(file)
            file.on('finish', () => {
              file.close()
              resolve()
            })
            file.on('error', reject)
          }
        )

        req.setTimeout(0)
        req.on('error', reject)
      }

      request(url)
    })
  }

  private static async downloadWithRetry(urls: string[], dest: string, onProgress: (p: number) => void): Promise<void> {
    let lastError: Error | null = null

    for (const url of urls) {
      for (let attempt = 1; attempt <= this.MAX_RETRIES; attempt++) {
        try {
          log.info(`Downloading LibreOffice (attempt ${attempt}/${this.MAX_RETRIES}) from ${url}`)
          await this.downloadFile(url, dest, onProgress)
          return
        } catch (error) {
          lastError = error instanceof Error ? error : new Error('Unknown download error')
          log.warn(`Download attempt failed: ${lastError.message}`)
          if (attempt < this.MAX_RETRIES) {
            await new Promise((resolve) => setTimeout(resolve, 3000))
          }
          if (existsSync(dest)) {
            try {
              rmSync(dest, { force: true })
            } catch {
              // ignore cleanup error
            }
          }
        }
      }
    }

    throw (lastError || new Error('Download failed'))
  }

  private static async run(command: string, args: string[], errorMessage: string, options?: { shell?: boolean }): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(command, args, { shell: Boolean(options?.shell) })
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${errorMessage}: ${code}`))))
      child.on('error', reject)
    })
  }

  static async downloadAndInstall(baseDir: string, onProgress: (p: number) => void): Promise<string> {
    if (!existsSync(baseDir)) {
      mkdirSync(baseDir, { recursive: true })
    }

    const cached = this.readSavedSofficePath(baseDir)
    if (cached) {
      await this.fixPermissionsIfNeeded(cached)
      onProgress(100)
      log.info(`LibreOffice ready from cache: ${cached}`)
      return cached
    }

    const platform = process.platform
    log.info(`Start downloading LibreOffice ${this.VERSION} to ${baseDir} for ${platform}`)

    if (platform === 'win32') {
      const filename = `LibreOfficePortable_${this.VERSION}_MultilingualStandard.paf.exe`
      const url = `https://sourceforge.net/projects/portableapps/files/LibreOffice%20Portable/${filename}/download`
      const installerPath = join(baseDir, filename)
      const portableRoot = join(baseDir, 'LibreOfficePortable')
      const sofficePath = join(portableRoot, 'App', 'libreoffice', 'program', 'soffice.exe')

      if (existsSync(sofficePath)) {
        await this.fixPermissionsIfNeeded(sofficePath)
        this.saveSofficePath(baseDir, sofficePath)
        onProgress(100)
        return sofficePath
      }

      if (!existsSync(installerPath)) {
        await this.downloadWithRetry([url], installerPath, onProgress)
      }

      onProgress(99)
      log.info('Extracting PortableApps exe...')
      await this.run(installerPath, ['/S', `/D=${portableRoot}`], 'Extract failed', { shell: true })

      this.saveSofficePath(baseDir, sofficePath)
      onProgress(100)
      return sofficePath
    }

    if (platform === 'darwin') {
      const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
      const archType = arch === 'arm64' ? 'aarch64' : 'x86_64'
      const filename = `LibreOffice_${this.VERSION}_MacOS_${archType}.dmg`
      const dmgPath = join(baseDir, filename)
      const appPath = join(baseDir, 'LibreOffice.app')
      const sofficePath = join(appPath, 'Contents', 'MacOS', 'soffice')

      if (existsSync(sofficePath)) {
        await this.fixPermissions(appPath, sofficePath)
        this.saveSofficePath(baseDir, sofficePath)
        onProgress(100)
        return sofficePath
      }

      if (!existsSync(dmgPath)) {
        await this.downloadWithRetry(this.getMacDownloadUrls(process.arch), dmgPath, onProgress)
      }

      const mountPoint = join(baseDir, 'temp_mount')
      if (!existsSync(mountPoint)) mkdirSync(mountPoint, { recursive: true })

      onProgress(99)
      log.info('Mounting DMG and copying...')
      try {
        await this.run('hdiutil', ['attach', dmgPath, '-mountpoint', mountPoint, '-nobrowse'], 'Mount failed')
        await cp(join(mountPoint, 'LibreOffice.app'), appPath, { recursive: true, force: true })
      } finally {
        try {
          await this.run('hdiutil', ['detach', mountPoint], 'Detach failed')
        } catch {
          // ignore detach failure
        }
      }

      await this.fixPermissions(appPath, sofficePath)
      this.saveSofficePath(baseDir, sofficePath)
      onProgress(100)
      return sofficePath
    }

    throw new Error('暂不支持当前平台的自动下载')
  }

  private static async fixPermissionsIfNeeded(sofficePath: string): Promise<void> {
    if (process.platform !== 'darwin') return
    try {
      const appPath = dirname(dirname(dirname(sofficePath)))
      if (appPath.endsWith('.app')) {
        await this.fixPermissions(appPath, sofficePath)
      }
    } catch (error) {
      log.warn(`Failed to repair cached LibreOffice permissions: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }
  }

  private static async fixPermissions(appPath: string, sofficePath: string): Promise<void> {
    if (process.platform !== 'darwin') return
    if (!existsSync(appPath) || !existsSync(sofficePath)) return

    log.info('Repairing macOS permissions for LibreOffice...')
    try {
      await this.run('xattr', ['-cr', appPath], 'xattr failed')
    } catch (error) {
      log.warn(`xattr failed: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }
    try {
      await this.run('chmod', ['-R', '+x', join(appPath, 'Contents', 'MacOS')], 'chmod failed')
    } catch (error) {
      log.warn(`chmod failed: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }
  }
}
