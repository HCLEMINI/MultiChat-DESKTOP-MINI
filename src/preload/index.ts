import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// 文件数据类型
interface FileData {
  filePath: string
  fileName: string
  mimeType: string
  size: number
}

interface GetFileInfoResult {
  success: boolean
  data?: FileData
  error?: string
}

// 自定义 API（极简版：仅窗口/文件/剪贴板/webview 鼠标与拖拽上传/存储/外部打开/版本号）
const api = {
  platform: process.platform,

  // 窗口控制
  minimizeWindow: (): void => ipcRenderer.send('window-minimize'),
  maximizeWindow: (): void => ipcRenderer.send('window-maximize'),
  closeWindow: (): void => ipcRenderer.send('window-close'),
  setWindowAlwaysOnTop: (pinned: boolean): Promise<{ success: boolean; data?: boolean; error?: string }> => ipcRenderer.invoke('window-set-always-on-top', pinned),

  // 文件 / 目录选择
  selectFile: (): Promise<string | null> => ipcRenderer.invoke('select-file'),
  selectDirectory: (): Promise<string | null> => ipcRenderer.invoke('select-directory'),
  getFileInfo: (filePath: string): Promise<GetFileInfoResult> => ipcRenderer.invoke('get-file-info', filePath),

  // 剪贴板
  readClipboardText: (): Promise<string> => ipcRenderer.invoke('read-clipboard-text'),
  readClipboardHTML: (): Promise<string> => ipcRenderer.invoke('read-clipboard-html'),
  readClipboardImage: (): Promise<GetFileInfoResult> => ipcRenderer.invoke('read-clipboard-image'),
  cleanupPasteTemp: (filePath: string): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('cleanup-paste-temp', filePath),
  createTempUploadFile: (params: { fileName: string; mimeType?: string; data: ArrayBuffer }): Promise<GetFileInfoResult> =>
    ipcRenderer.invoke('create-temp-upload-file', params),
  cleanupUploadTemp: (filePath: string): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('cleanup-upload-temp', filePath),

  // 向 webview 发送鼠标事件
  sendMouseClick: (webContentsId: number, x: number, y: number): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('send-mouse-click', { webContentsId, x, y }),
  sendMouseMove: (webContentsId: number, x: number, y: number): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('send-mouse-move', { webContentsId, x, y }),

  // 文件拖拽上传到 webview（CDP）
  dispatchFileDrop: (webContentsId: number, filePath: string, x: number, y: number): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('dispatch-file-drop', { webContentsId, filePath, x, y }),

  // 存储透传
  storeGet: (key: string): Promise<unknown> => ipcRenderer.invoke('store-get', key),
  storeSet: (key: string, value: unknown): Promise<void> => ipcRenderer.invoke('store-set', key, value),
  storeDelete: (key: string): Promise<void> => ipcRenderer.invoke('store-delete', key),

  // 用系统资源管理器打开路径
  openPath: (path: string): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('open-path', path),

  // 打开外部浏览器窗口
  openBrowserWindow: (url: string): Promise<void> => ipcRenderer.invoke('open-browser-window', url),

  // 应用版本号
  getAppVersion: (): Promise<{ success: boolean; data?: string; error?: string }> => ipcRenderer.invoke('app:get-version'),

  // 监听 Gemini 账号切换事件
  onGeminiAccountSwitched: (callback: (url: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, url: string) => callback(url)
    ipcRenderer.on('gemini-account-switched', listener)
    return () => { ipcRenderer.removeListener('gemini-account-switched', listener) }
  },

  // 监听主窗口 hide/show 事件（webview 休眠调度用）
  onWindowVisibility: (callback: (visible: boolean) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, visible: boolean): void => callback(visible)
    ipcRenderer.on('window-visibility', listener)
    return () => { ipcRenderer.removeListener('window-visibility', listener) }
  },

  // 窗口拖拽
  windowDragStart: (): void => { if (process.platform !== 'darwin') ipcRenderer.send('window-drag-start') },
  windowDragMove: (): void => { if (process.platform !== 'darwin') ipcRenderer.send('window-drag-move') },
  windowDragEnd: (): void => { if (process.platform !== 'darwin') ipcRenderer.send('window-drag-end') }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore - 在非隔离上下文中直接挂载到 window，类型定义在 env.d.ts
  window.electron = electronAPI
  // @ts-ignore - 在非隔离上下文中直接挂载到 window，类型定义在 env.d.ts
  window.api = api
}
