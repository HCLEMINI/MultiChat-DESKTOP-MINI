/**
 * IPC 处理器模块（极简版）
 * 仅保留：窗口控制 / 右键菜单 / 文件与剪贴板 / webview 鼠标事件与文件拖拽上传 / 存储透传 / 打开路径与外部窗口 / 版本号。
 * 已移除：总结链路、API 校验、缓存导入导出、图片下载、任务拆分等全部非核心能力。
 */

import { app, ipcMain, dialog, clipboard, BrowserWindow, shell, screen } from 'electron'
import { basename, extname, join, dirname, resolve } from 'path'
import { stat, writeFile, mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'os'
import type Store from 'electron-store'

/**
 * 注册所有 IPC 处理器
 * @param store Electron Store 实例
 * @param getMainWindow 获取主窗口的函数
 * @param openBrowserWindowInternal 打开内部浏览器窗口的函数
 */
export function registerIpcHandlers(
    store: Store<Record<string, unknown>>,
    getMainWindow: () => BrowserWindow | null,
    openBrowserWindowInternal: (url: string) => void
): void {
    let customMaximizeState: {
        windowId: number
        restoreBounds: Electron.Rectangle
    } | null = null

    const restoreCustomMaximizedWindowForDrag = (win: BrowserWindow, cursorPoint: Electron.Point): void => {
        if (process.platform !== 'win32' || customMaximizeState?.windowId !== win.id) return

        const maximizedBounds = win.getBounds()
        const restoreBounds = customMaximizeState.restoreBounds
        const workArea = screen.getDisplayNearestPoint(cursorPoint).workArea
        const cursorRatioX = Math.min(1, Math.max(0, (cursorPoint.x - maximizedBounds.x) / maximizedBounds.width))
        const unclampedX = Math.round(cursorPoint.x - restoreBounds.width * cursorRatioX)
        const maxX = Math.max(workArea.x, workArea.x + workArea.width - restoreBounds.width)

        win.setBounds({
            ...restoreBounds,
            x: Math.min(maxX, Math.max(workArea.x, unclampedX)),
            y: workArea.y
        }, false)
        customMaximizeState = null
    }

    const toggleWindowsCustomMaximize = (win: BrowserWindow): void => {
        if (customMaximizeState?.windowId === win.id) {
            const restoreBounds = customMaximizeState.restoreBounds
            customMaximizeState = null
            win.setBounds(restoreBounds, false)
            return
        }

        // 绕过 Windows 原生 maximize() 的 DWM / Chromium swap-chain 重建（多 webview 主窗口会短暂黑帧）。
        const workArea = screen.getDisplayMatching(win.getBounds()).workArea
        customMaximizeState = {
            windowId: win.id,
            restoreBounds: win.getBounds()
        }
        win.setBounds(workArea, false)
    }

    // macOS 使用原生 traffic lights 与 app-region 拖动，不注册 Windows 风格的手动拖动 IPC。
    if (process.platform !== 'darwin') {
      let dragState: {
        windowId: number
        startMousePoint: Electron.Point
        startContentBounds: Electron.Rectangle
      } | null = null

      ipcMain.on('window-drag-start', (event) => {
        const win = BrowserWindow.fromWebContents(event.sender)
        if (!win) return
        const cursorPoint = screen.getCursorScreenPoint()
        restoreCustomMaximizedWindowForDrag(win, cursorPoint)
        dragState = {
          windowId: win.id,
          startMousePoint: cursorPoint,
          startContentBounds: win.getContentBounds()
        }
      })

      ipcMain.on('window-drag-move', (event) => {
        if (!dragState) return
        const win = BrowserWindow.fromWebContents(event.sender)
        if (!win || win.id !== dragState.windowId) return

        const currentMousePoint = screen.getCursorScreenPoint()
        const deltaX = currentMousePoint.x - dragState.startMousePoint.x
        const deltaY = currentMousePoint.y - dragState.startMousePoint.y

        // 固定内容尺寸，避免 Windows 隐形边框在 setPosition 中被递归累加。
        win.setContentBounds({
          x: dragState.startContentBounds.x + deltaX,
          y: dragState.startContentBounds.y + deltaY,
          width: dragState.startContentBounds.width,
          height: dragState.startContentBounds.height
        })
      })

      ipcMain.on('window-drag-end', () => {
        dragState = null
      })
    }

    // 右键菜单操作（复制 / 粘贴 / 图片另存为）
    ipcMain.handle('perform-contextmenu-action', async (_event, args: { wcId: number, action: 'copy' | 'paste' | 'save-image', data?: { url?: string } }) => {
        try {
            const { webContents } = require('electron')
            const allWc = webContents.getAllWebContents()
            const target = allWc.find((w: Electron.WebContents) => w.id === args.wcId)

            if (!target) {
                return { success: false, error: '未找到目标内容窗口' }
            }

            if (args.action === 'copy') {
                target.focus()
                target.copy()
                return { success: true }
            }
            if (args.action === 'paste') {
                const focusedWindow = BrowserWindow.getFocusedWindow()
                if (focusedWindow && !focusedWindow.isDestroyed()) {
                    focusedWindow.focus()
                }
                target.focus()
                const modifier = process.platform === 'darwin' ? 'command' : 'control'
                target.sendInputEvent({ type: 'keyDown', keyCode: 'V', modifiers: [modifier] })
                target.sendInputEvent({ type: 'keyUp', keyCode: 'V', modifiers: [modifier] })
                return { success: true, method: 'native-keyboard-paste' }
            }
            if (args.action === 'save-image') {
                const url = args.data?.url || ''
                let ext = 'png'
                let name = 'image.png'
                try {
                    const u = new URL(url)
                    const base = basename(u.pathname) || ''
                    const idx = base.lastIndexOf('.')
                    ext = idx !== -1 ? base.slice(idx + 1) : ext
                    name = base || `image.${ext}`
                } catch {
                    // URL 解析失败时使用默认文件名
                }

                const result = await dialog.showSaveDialog({
                    title: '图片另存为',
                    defaultPath: name,
                    filters: [{ name: '图片', extensions: [ext, 'png', 'jpg', 'jpeg', 'gif', 'webp'] }]
                })
                if (result.canceled || !result.filePath) {
                    return { success: false, error: '用户取消' }
                }
                const savePath = result.filePath

                if (url.startsWith('data:')) {
                    const match = url.match(/^data:(.*?);base64,(.*)$/)
                    if (!match) return { success: false, error: '无效图片数据' }
                    const content = Buffer.from(match[2], 'base64')
                    const { writeFile } = await import('fs/promises')
                    await writeFile(savePath, content)
                    return { success: true, filePath: savePath }
                }

                const session = target.session
                const once = (_ev: Electron.Event, item: Electron.DownloadItem): void => {
                    if (item.getURL() === url) {
                        item.setSavePath(savePath)
                        session.removeListener('will-download', once)
                    }
                }
                session.on('will-download', once)
                target.downloadURL(url)
                return { success: true, filePath: savePath }
            }

            return { success: false, error: '未知操作' }
        } catch (error) {
            return { success: false, error: String(error) }
        }
    })

    // 窗口控制
    ipcMain.on('window-minimize', () => {
        getMainWindow()?.minimize()
    })

    ipcMain.on('window-maximize', () => {
        const win = getMainWindow()
        if (!win) return
        if (process.platform === 'win32') {
            toggleWindowsCustomMaximize(win)
        } else if (win.isMaximized()) {
            win.unmaximize()
        } else {
            win.maximize()
        }
    })

    ipcMain.on('window-close', (event) => {
        BrowserWindow.fromWebContents(event.sender)?.close()
    })

    ipcMain.handle('window-set-always-on-top', (event, pinned: boolean) => {
        const win = BrowserWindow.fromWebContents(event.sender)
        if (!win || win.isDestroyed()) return { success: false, error: '窗口已销毁' }
        win.setAlwaysOnTop(pinned)
        return { success: true, data: win.isAlwaysOnTop() }
    })

    // 文件选择 / 导出目录选择
    ipcMain.handle('select-file', async () => {
        const result = await dialog.showOpenDialog({ properties: ['openFile'] })
        if (result.canceled) return null
        return result.filePaths[0]
    })

    ipcMain.handle('select-directory', async () => {
        const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
        if (result.canceled) return null
        return result.filePaths[0]
    })

    ipcMain.handle('get-file-info', async (_event, filePath: string) => {
        try {
            const info = await stat(filePath)
            const fileName = basename(filePath)
            const ext = extname(filePath).toLowerCase()

            const mimeTypes: Record<string, string> = {
                '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
                '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf',
                '.txt': 'text/plain', '.md': 'text/markdown', '.markdown': 'text/markdown',
                '.json': 'application/json', '.csv': 'text/csv',
                '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            }

            return {
                success: true,
                data: { filePath, fileName, mimeType: mimeTypes[ext] || 'application/octet-stream', size: info.size }
            }
        } catch (error) {
            return { success: false, error: String(error) }
        }
    })

    // 剪贴板
    ipcMain.handle('read-clipboard-text', () => clipboard.readText())
    ipcMain.handle('read-clipboard-html', () => clipboard.readHTML())
    ipcMain.handle('read-clipboard-image', async () => {
        try {
            const image = clipboard.readImage()
            if (image.isEmpty()) {
                return { success: false, error: '剪贴板中没有图片' }
            }
            const buffer = image.toPNG()
            const tempDir = await mkdtemp(join(tmpdir(), 'multichat-paste-'))
            const filePath = join(tempDir, 'pasted-image.png')
            await writeFile(filePath, buffer)
            return {
                success: true,
                data: { filePath, fileName: 'pasted-image.png', mimeType: 'image/png', size: buffer.length }
            }
        } catch (error) {
            return { success: false, error: String(error) }
        }
    })

    // 渲染层拖入文件 → 落临时文件（不信任 renderer 的 File.path）
    ipcMain.handle('create-temp-upload-file', async (_event, params: {
        fileName: string
        mimeType?: string
        data: ArrayBuffer | Uint8Array
    }) => {
        try {
            if (!params || typeof params.fileName !== 'string' || !params.fileName.trim()) {
                return { success: false, error: '缺少文件名' }
            }
            const safeFileName = basename(params.fileName)
            if (!safeFileName || safeFileName === '.' || safeFileName === '..') {
                return { success: false, error: '文件名无效' }
            }

            const data = params.data
            let bytes: Uint8Array
            if (data instanceof ArrayBuffer) {
                bytes = new Uint8Array(data)
            } else if (ArrayBuffer.isView(data)) {
                bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
            } else {
                return { success: false, error: '文件内容无效' }
            }

            const tempDir = await mkdtemp(join(tmpdir(), 'multichat-uploads-'))
            const filePath = join(tempDir, safeFileName)
            await writeFile(filePath, bytes)
            return {
                success: true,
                data: { filePath, fileName: safeFileName, mimeType: params.mimeType || 'application/octet-stream', size: bytes.byteLength }
            }
        } catch (error) {
            return { success: false, error: String(error) }
        }
    })

    ipcMain.handle('cleanup-upload-temp', async (_event, filePath: string) => {
        if (!filePath || typeof filePath !== 'string') return { success: false, error: 'invalid filePath' }
        const tempRoot = resolve(tmpdir())
        const targetDir = resolve(dirname(filePath))
        const dirName = basename(targetDir)
        if (dirname(targetDir) !== tempRoot || !dirName.startsWith('multichat-uploads-')) {
            return { success: false, error: 'path not under multichat upload temp root' }
        }
        try {
            await rm(targetDir, { recursive: true, force: true })
            return { success: true }
        } catch (error) {
            return { success: false, error: String(error) }
        }
    })

    ipcMain.handle('cleanup-paste-temp', async (_event, filePath: string) => {
        if (!filePath || typeof filePath !== 'string') return { success: false, error: 'invalid filePath' }
        const resolved = resolve(dirname(filePath))
        const base = resolve(join(tmpdir(), 'multichat-paste-'))
        if (!resolved.startsWith(base)) {
            return { success: false, error: 'path not under multichat-paste temp root' }
        }
        try {
            await rm(resolved, { recursive: true, force: true })
            return { success: true }
        } catch (e) {
            return { success: false, error: String(e) }
        }
    })

    // 向 webview 发送鼠标事件（触发复制按钮 / Hover 菜单等）
    ipcMain.handle('send-mouse-click', async (_event, params: { webContentsId: number, x: number, y: number }) => {
        try {
            const { webContents } = require('electron')
            const wc = webContents.fromId(params.webContentsId)
            if (!wc) return { success: false, error: '未找到 webContents' }
            wc.sendInputEvent({ type: 'mouseDown', x: Math.round(params.x), y: Math.round(params.y), button: 'left', clickCount: 1 })
            await new Promise(r => setTimeout(r, 50))
            wc.sendInputEvent({ type: 'mouseUp', x: Math.round(params.x), y: Math.round(params.y), button: 'left', clickCount: 1 })
            return { success: true }
        } catch (error) {
            return { success: false, error: String(error) }
        }
    })

    ipcMain.handle('send-mouse-move', async (_event, params: { webContentsId: number, x: number, y: number }) => {
        try {
            const { webContents } = require('electron')
            const wc = webContents.fromId(params.webContentsId)
            if (!wc) return { success: false, error: '未找到 webContents' }
            wc.sendInputEvent({ type: 'mouseMove', x: Math.round(params.x), y: Math.round(params.y) })
            return { success: true }
        } catch (error) {
            return { success: false, error: String(error) }
        }
    })

    // 文件拖拽上传到 webview（CDP dispatchDragEvent）
    ipcMain.handle('dispatch-file-drop', async (_event, params: {
        webContentsId: number
        filePath: string
        x: number
        y: number
    }) => {
        let attachedByUs = false
        try {
            const { webContents } = require('electron')
            const wc = webContents.fromId(params.webContentsId)
            if (!wc) return { success: false, error: '未找到 webContents' }

            const x = Math.max(0, Math.round(params.x))
            const y = Math.max(0, Math.round(params.y))
            try {
                if (!wc.debugger.isAttached()) {
                    wc.debugger.attach('1.3')
                    attachedByUs = true
                }
            } catch (error) {
                return { success: false, error: `无法附加调试器: ${String(error)}` }
            }

            const dragData = { items: [], files: [params.filePath], dragOperationsMask: 1 }
            await wc.debugger.sendCommand('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data: dragData })
            await wc.debugger.sendCommand('Input.dispatchDragEvent', { type: 'dragOver', x, y, data: dragData })
            await wc.debugger.sendCommand('Input.dispatchDragEvent', { type: 'drop', x, y, data: dragData })
            return { success: true }
        } catch (error) {
            return { success: false, error: String(error) }
        } finally {
            try {
                const { webContents } = require('electron')
                const wc = webContents.fromId(params.webContentsId)
                if (wc && attachedByUs && wc.debugger.isAttached()) {
                    wc.debugger.detach()
                }
            } catch {
                // 调试器可能已自动分离
            }
        }
    })

    // 存储透传
    ipcMain.handle('store-get', (_event, key: string) => store.get(key))
    ipcMain.handle('store-set', (_event, key: string, value: unknown) => { store.set(key, value) })
    ipcMain.handle('store-delete', (_event, key: string) => { store.delete(key) })

    // 用系统资源管理器打开路径
    ipcMain.handle('open-path', async (_event, path: string) => {
        if (!path || typeof path !== 'string') return { success: false, error: '路径为空' }
        const err = await shell.openPath(path)
        return err ? { success: false, error: err } : { success: true }
    })

    // 打开外部浏览器窗口
    ipcMain.handle('open-browser-window', (_event, url: string) => {
        openBrowserWindowInternal(url)
    })

    // 应用版本号
    ipcMain.handle('app:get-version', () => ({ success: true, data: app.getVersion() }))
}
