import { app } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { createHash } from 'crypto'
import log from 'electron-log/main'

export interface User {
  id: string
  username: string
  createdAt: string
}

interface AuthData {
  users: User[]
  passwords: Record<string, string> // username -> hashed password
  currentUser: string | null
}

class AuthService {
  private static instance: AuthService
  private authFile: string
  private authData: AuthData

  private constructor() {
    const dataDir = join(app.getPath('userData'), 'data')
    if (!existsSync(dataDir)) {
      mkdirSync(dataDir, { recursive: true })
    }
    
    this.authFile = join(dataDir, 'auth.json')
    this.authData = this.loadAuthData()
  }

  public static getInstance(): AuthService {
    if (!AuthService.instance) {
      AuthService.instance = new AuthService()
    }
    return AuthService.instance
  }

  private loadAuthData(): AuthData {
    if (existsSync(this.authFile)) {
      try {
        const data = readFileSync(this.authFile, 'utf-8')
        return JSON.parse(data)
      } catch (error) {
        log.error('Failed to load auth data:', error)
      }
    }
    return {
      users: [],
      passwords: {},
      currentUser: null
    }
  }

  private saveAuthData(): void {
    try {
      writeFileSync(this.authFile, JSON.stringify(this.authData, null, 2), 'utf-8')
    } catch (error) {
      log.error('Failed to save auth data:', error)
    }
  }

  private hashPassword(password: string): string {
    return createHash('sha256').update(password).digest('hex')
  }

  public register(username: string, password: string): { success: boolean; error?: string } {
    // 检查用户名是否已存在
    if (this.authData.users.some(u => u.username === username)) {
      return { success: false, error: '用户名已存在' }
    }

    // 创建新用户
    const user: User = {
      id: `user_${Date.now()}`,
      username,
      createdAt: new Date().toISOString()
    }

    this.authData.users.push(user)
    this.authData.passwords[username] = this.hashPassword(password)
    this.authData.currentUser = username
    this.saveAuthData()

    log.info(`User registered: ${username}`)
    return { success: true }
  }

  public login(username: string, password: string, rememberMe: boolean = true): { success: boolean; error?: string; user?: User } {
    // 查找用户
    const user = this.authData.users.find(u => u.username === username)
    if (!user) {
      return { success: false, error: '用户名或密码错误' }
    }

    // 验证密码
    const hashedPassword = this.hashPassword(password)
    if (this.authData.passwords[username] !== hashedPassword) {
      return { success: false, error: '用户名或密码错误' }
    }

    // 如果选择记住我，则保存登录状态
    if (rememberMe) {
      this.authData.currentUser = username
      this.saveAuthData()
    }

    log.info(`User logged in: ${username}, rememberMe: ${rememberMe}`)
    return { success: true, user }
  }

  public logout(): { success: boolean } {
    this.authData.currentUser = null
    this.saveAuthData()
    log.info('User logged out')
    return { success: true }
  }

  public getCurrentUser(): User | null {
    if (!this.authData.currentUser) {
      return null
    }
    return this.authData.users.find(u => u.username === this.authData.currentUser) || null
  }

  public isLoggedIn(): boolean {
    return this.authData.currentUser !== null
  }

  public checkStatus(): { isLoggedIn: boolean; user?: User } {
    const user = this.getCurrentUser()
    return {
      isLoggedIn: this.isLoggedIn(),
      user: user || undefined
    }
  }
}

export { AuthService }