import { app, shell, BrowserWindow, ipcMain, dialog, Tray, Menu, nativeImage } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import log from 'electron-log/main'
import { setupIpcHandlers } from './ipc'
import { ModelManager } from './services/modelManager'
import { DatabaseService } from './services/databaseService'
import { SettingsService } from './services/settingsService'
import { ChatService } from './services/chatService'
import { LlamaCppBinaryService } from './services/llamaCppBinaryService'

// 初始化日志
log.initialize()
log.transports.file.level = 'info'
log.transports.console.level = 'debug'

// 全局异常处理
process.on('uncaughtException', (error) => {
  log.error('Uncaught Exception:', error)
  app.exit(1)
})

process.on('unhandledRejection', (reason) => {
  log.error('Unhandled Rejection:', reason)
})

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null

// 创建系统托盘
function createTray(): void {
  log.info('Creating system tray...')
  
  // 创建托盘图标 - 使用内联SVG转换为图标
  const iconSize = 16
  const icon = nativeImage.createEmpty()
  
  // 创建一个简单的托盘图标
  const trayIcon = nativeImage.createFromDataURL(
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAABHNCSVQICAgIfAhkiAAAAAlwSFlzAAAAdgAAAHYBTnsmCAAAABl0RVh0U29mdHdhcmUAd3d3Lmlua3NjYXBlLm9yZ5vuPBoAAADlSURBVDiNpZMxDoJAEEXfLhZewMrCxsrewcbOG3gFb+AN7LyBhYWVhY2FN7CxsLCwsLCwsLDwBAt7CwvZxE8hmWEY/J8/MwwIYA9cAU/1WQcOgDNwAJaqvgL2wFbdvYAtcASegRkwBx6BO+AGmKj6CThU9w1wD8yU/Qicq/sGOACvwByYq/oROFT3DXAALoEZcAUsgFdgDzwCV8BM1U/AobpvVfcNcAAsgAVwBawVvQPOgAVwBkyBCbAG3oAb4BqYAXNgCkyANfAG3ADXwAw4V/cNcAAsgAVwVfQOcAAsgDNgCkyANfAG3AAz4Fjdt8A+sACugKm6b4EDYAGcA8+qvgeOgAVwDkyBCbAG3oAbYAYcq/sWuAcWwBUwVfctcAAsgHPgWdX3wCGwAM6BKTAB1sAbcAPMgGN13wL3wAK4AqbqvgUOgAVwDkyBCbAG3oAbYAYcq/sWuAf+AJH0J1a7m9lZAAAAAElFTkSuQmCC'
  )
  
  tray = new Tray(trayIcon)
  tray.setToolTip('DocMind - 本地知识库')
  
  const contextMenu = Menu.buildFromTemplate([
    {
      label: '显示 DocMind',
      click: () => {
        if (mainWindow) {
          mainWindow.show()
          mainWindow.focus()
        }
      }
    },
    {
      label: '隐藏到托盘',
      click: () => {
        mainWindow?.hide()
      }
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        app.quit()
      }
    }
  ])
  
  tray.setContextMenu(contextMenu)
  
  // 双击托盘图标显示窗口
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show()
      mainWindow.focus()
    }
  })
  
  log.info('System tray created successfully')
}

function createWindow(): void {
  log.info('Creating main window...')

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    show: false,
    autoHideMenuBar: false,
    frame: true,
    titleBarStyle: 'default',
    backgroundColor: '#FFFFFF',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    log.info('Window ready to show')
    mainWindow?.show()
  })

  // 最小化到托盘而不是关闭
  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault()
      mainWindow?.hide()
      log.info('Window hidden to tray')
    }
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  // 打开开发者工具
  if (is.dev) {
    mainWindow.webContents.openDevTools()
  }

  log.info('Main window created successfully')
}

// 应用初始化
app.whenReady().then(async () => {
  log.info('App is ready, initializing...')

  // 设置应用ID
  electronApp.setAppUserModelId('com.docmind.app')

  // 默认打开开发工具
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // 初始化数据库服务
  log.info('Initializing database...')
  const databaseService = DatabaseService.getInstance()
  databaseService.initialize()
  
  // 初始化设置服务
  log.info('Initializing settings service...')
  const settingsService = SettingsService.getInstance()
  await settingsService.initialize()
  
  // 初始化聊天服务
  log.info('Initializing chat service...')
  const chatService = ChatService.getInstance()
  chatService.initialize()
  
  // 初始化IPC处理器
  setupIpcHandlers()
  
  // 初始化模型管理器
  const modelManager = ModelManager.getInstance()
  await modelManager.initialize()

  // 自动准备 llama.cpp 二进制（后台执行，不阻塞窗口加载）
  const llamaCppBinaryService = LlamaCppBinaryService.getInstance()
  void llamaCppBinaryService.ensureInstalled().then((status) => {
    if (status.error) {
      log.error('llama.cpp binary setup failed:', status.error)
      return
    }
    log.info('llama.cpp binary setup completed:', status.binaries)
  })

  // 创建系统托盘
  createTray()

  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  log.info('All windows closed')
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// 标记应用是否正在退出
app.isQuitting = false

// 窗口最小化到托盘
app.on('before-quit', () => {
  log.info('App is quitting...')
  app.isQuitting = true
})
