
import { app, BrowserWindow, nativeTheme, session } from 'electron'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { join } from 'path'
import { readdir, rm } from 'fs/promises'
import { tmpdir } from 'os'
import Store from 'electron-store'
import { registerIpcHandlers } from './ipcHandlers'
import { createWindow, getMainWindow, openBrowserWindowInternal, setQuitting } from './webviewManager'

// 仅 Windows 需要该 GPU 后端修复；macOS 使用系统原生图形栈，不能套用 Windows 开关。
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('use-angle', 'gl')
}

// ============ 便携模式支持 ============

// 检测是否为便携版运行模式
function isPortableMode(): boolean {
  try {
    const fs = require('fs')
    const portableMarker = join(app.getAppPath(), '..', 'portable.txt')
    return fs.existsSync(portableMarker)
  } catch {
    return false
  }
}

// 获取数据存储路径
function getDataPath(): string {
  if (isPortableMode()) {
    const portableDataPath = join(app.getAppPath(), '..', 'data')
    try {
      const fs = require('fs')
      if (!fs.existsSync(portableDataPath)) {
        fs.mkdirSync(portableDataPath, { recursive: true })
      }
      return portableDataPath
    } catch (e) {
      console.error('Failed to create portable data directory:', e)
      return app.getPath('userData')
    }
  }
  return app.getPath('userData')
}

// 配置 Session 数据路径
function configureSessionPath(): void {
  if (isPortableMode()) {
    const sessionDataPath = join(getDataPath(), 'session')
    app.setPath('userData', sessionDataPath)
    app.setPath('sessionData', sessionDataPath)
  }
}

// 清理应用遗留的临时上传目录
async function cleanupTempUploadDirs(): Promise<void> {
  try {
    const tempRoot = tmpdir()
    const entries = await readdir(tempRoot, { withFileTypes: true })

    // multichat-uploads-* 与 multichat-paste-* 目录（文件上传 / 粘贴图片临时区）
    const multichatDirs = entries
      .filter(e => e.isDirectory() && (e.name.startsWith('multichat-uploads-') || e.name.startsWith('multichat-paste-')))
      .map(e => join(tempRoot, e.name))

    for (const dir of multichatDirs) {
      try {
        await rm(dir, { recursive: true, force: true })
        console.log('[Main] 清理临时目录:', dir)
      } catch (e) {
        console.warn('[Main] 清理临时目录失败:', dir, e)
      }
    }
  } catch (e) {
    console.warn('[Main] 读取临时目录失败:', e)
  }
}

// ============ 单实例锁定 ============
const gotTheLock = app.requestSingleInstanceLock()

if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const mainWindow = getMainWindow()
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    } else {
      createWindow()
    }
  })

  // ============ 初始化 ============

  // 在应用启动前配置路径
  configureSessionPath()

  const dataPath = getDataPath()
  console.log('[Main] 数据目录:', dataPath)
  console.log('[Main] 运行模式:', isPortableMode() ? '🎒 便携版' : '💿 安装版')

  // 初始化 electron-store
  const store = new Store({
    name: is.dev ? 'config-dev' : 'config',
    cwd: dataPath
  })

  // ============ 应用生命周期 ============

  // 1. 禁用 Blink Automation 控制标识，避免被 Cloudflare Turnstile 等真人验证拦截
  app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled')
  // 2. 禁用 QUIC (HTTP/3) 协议，避免在 Clash Verge/TUN 虚拟网卡模式下 UDP 443 转发丢包导致页面假死空白
  app.commandLine.appendSwitch('disable-quic')

  app.whenReady().then(async () => {
    // 强制所有 Webview 和原生控件使用浅色模式，与应用 UI 保持一致
    nativeTheme.themeSource = 'light'

    // ============ 代理 ============
    // 默认走本地代理 127.0.0.1:7899（Clash Verge 等）。覆盖所有 webview（persist:shared）与默认会话。
    // 修改/关闭：编辑 %APPDATA%\multichat\config.json 的 "proxy" 键（置空或 "direct" 即直连）。
    const proxy = (store.get('proxy') as string | undefined) ?? '127.0.0.1:7899'
    const proxyTrim = (proxy || '').trim()
    const proxyConfig: Electron.ProxyConfig = (proxyTrim && proxyTrim.toLowerCase() !== 'direct')
      ? { proxyRules: proxyTrim }
      : { mode: 'direct' }
    console.log('[Main] 代理:', proxyTrim && proxyTrim.toLowerCase() !== 'direct' ? proxyTrim : 'direct（直连）')
    await Promise.all([
      session.fromPartition('persist:shared').setProxy(proxyConfig),
      session.defaultSession.setProxy(proxyConfig)
    ])

    // 清理遗留的临时文件
    void cleanupTempUploadDirs()

    // 设置应用 ID
    electronApp.setAppUserModelId('com.multichat.app')

    // 优化快捷键
    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    // 注册所有 IPC 处理器
    // 注入依赖：Store 实例，获取主窗口函数，打开浏览器窗口函数
    registerIpcHandlers(store, getMainWindow, openBrowserWindowInternal)

    // 创建主窗口
    createWindow()

    app.on('activate', function () {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('before-quit', () => {
    setQuitting(true)
  })

  // 精简版无托盘/全局快捷键：所有窗口关闭即退出应用（mac 除外，遵循平台惯例）
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
