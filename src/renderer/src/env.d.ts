/// <reference types="vite/client" />

import { ElectronAPI } from '@electron-toolkit/preload'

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

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      platform: NodeJS.Platform
      minimizeWindow: () => void
      maximizeWindow: () => void
      closeWindow: () => void
      setWindowAlwaysOnTop: (pinned: boolean) => Promise<{ success: boolean; data?: boolean; error?: string }>
      selectFile: () => Promise<string | null>
      selectDirectory: () => Promise<string | null>
      getFileInfo: (filePath: string) => Promise<GetFileInfoResult>
      readClipboardText: () => Promise<string>
      readClipboardHTML: () => Promise<string>
      readClipboardImage: () => Promise<GetFileInfoResult>
      cleanupPasteTemp: (filePath: string) => Promise<{ success: boolean; error?: string }>
      createTempUploadFile: (params: { fileName: string; mimeType?: string; data: ArrayBuffer }) => Promise<GetFileInfoResult>
      cleanupUploadTemp: (filePath: string) => Promise<{ success: boolean; error?: string }>
      sendMouseClick: (webContentsId: number, x: number, y: number) => Promise<{ success: boolean; error?: string }>
      sendMouseMove: (webContentsId: number, x: number, y: number) => Promise<{ success: boolean; error?: string }>
      dispatchFileDrop: (webContentsId: number, filePath: string, x: number, y: number) => Promise<{ success: boolean; error?: string }>
      storeGet: (key: string) => Promise<unknown>
      storeSet: (key: string, value: unknown) => Promise<void>
      storeDelete: (key: string) => Promise<void>
      openPath: (path: string) => Promise<{ success: boolean; error?: string }>
      openBrowserWindow: (url: string) => Promise<void>
      getAppVersion: () => Promise<{ success: boolean; data?: string; error?: string }>
      onGeminiAccountSwitched: (callback: (url: string) => void) => () => void
      onWindowVisibility: (callback: (visible: boolean) => void) => () => void
      windowDragStart: () => void
      windowDragMove: () => void
      windowDragEnd: () => void
    }
  }
}

export { }
