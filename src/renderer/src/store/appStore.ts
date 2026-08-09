import { create } from 'zustand'
import type { WebviewCardRef, FileUploadData } from '../components/WebviewCard'

// AI 平台 logo 本地资源
import chatgptLogo from '../assets/logos/chatgpt.svg'
import geminiLogo from '../assets/logos/gemini.png'
import grokLogo from '../assets/logos/grok.png'
import claudeLogo from '../assets/logos/claude.svg'
import perplexityLogo from '../assets/logos/perplexity.png'
import arenaLogo from '../assets/logos/arena.png'
import doubaoLogo from '../assets/logos/doubao.png'
import yuanbaoLogo from '../assets/logos/yuanbao.png'
import qwenLogo from '../assets/logos/qwen.svg'
import deepseekLogo from '../assets/logos/deepseek.png'
import kimiLogo from '../assets/logos/kimi.ico'
import chatglmLogo from '../assets/logos/chatglm.ico'
import yiyanLogo from '../assets/logos/yiyan.ico'

// 模型配置类型
export interface ModelConfig {
  id: string
  name: string
  url: string
  logo: string
  enabled: boolean
}

// 发送结果类型
export interface SendResult {
  modelId: string
  success: boolean
  error?: string
}

// 显示模式类型：单列、双列、三列、四窗口（田字格）
export type DisplayMode = 'one' | 'two' | 'three' | 'four'

// 应用状态类型
interface AppState {
  // 多AI模式下各个槽位选中的模型 ID 列表
  multiAiSlots: string[]
  setMultiAiSlots: (slots: string[]) => void

  // 窗口布局
  multiAiDisplayMode: DisplayMode
  displayMode: DisplayMode
  setDisplayMode: (mode: DisplayMode) => void

  paneRatios: number[] | null
  setPaneRatios: (ratios: number[]) => void
  resetPaneRatios: () => void

  // 模型配置
  models: ModelConfig[]
  updateModel: (id: string, config: Partial<ModelConfig>) => void
  toggleModel: (id: string) => void
  reorderModels: (newOrder: string[]) => void
  swapModelInSlot: (slotIndex: number, newModelId: string) => void

  // Webview 引用（用于发送消息）
  webviewRefs: Map<string, WebviewCardRef>
  registerWebviewRef: (id: string, ref: WebviewCardRef) => void
  unregisterWebviewRef: (id: string, ref: WebviewCardRef) => void
  activeWebviewTimes: Map<string, number>
  markWebviewActive: (modelId: string) => void
  enforceWebviewCapacity: () => Promise<void>
  isMainWindowVisible: boolean
  setMainWindowVisible: (visible: boolean) => void

  // 发送状态
  isSending: boolean
  lastSendResults: SendResult[]
  textInserted: boolean // 文字是否已输入到 webview
  setTextInserted: (inserted: boolean) => void
  activeModels: ModelConfig[]
  setActiveModels: (models: ModelConfig[]) => void

  // 只输入文字到所有模型的输入框，不发送
  insertTextToAll: (message: string) => Promise<SendResult[]>
  // 清空所有模型的输入框
  clearInputToAll: () => Promise<SendResult[]>
  // 发送消息到所有启用的模型（从已输入的文本发送）
  sendMessageToAll: (message: string) => Promise<SendResult[]>

  // 文件上传状态
  isUploading: boolean
  uploadProgress: Record<string, 'pending' | 'uploading' | 'success' | 'error'>
  // 上传文件到所有模型
  uploadFileToAll: (fileData: FileUploadData) => Promise<SendResult[]>

  // 会话状态
  isNewSession: boolean
  setNewSession: (isNew: boolean) => void
  chatSessionVersion: number
}

/**
 * 根据显示模式获取要显示的模型列表
 */
export function getDisplayedModels(
  models: ModelConfig[],
  displayMode: DisplayMode,
  multiAiSlots?: string[]
): ModelConfig[] {
  let displayCount: number
  switch (displayMode) {
    case 'one': displayCount = 1; break
    case 'two': displayCount = 2; break
    case 'four': displayCount = 4; break
    case 'three':
    default: displayCount = 3; break
  }

  if (multiAiSlots) {
    return Array.from({ length: displayCount }, (_, index) => {
      const slotId = multiAiSlots[index]
      return models.find(m => m.id === slotId) || models[index % models.length]
    })
  }

  return models.slice(0, displayCount)
}

// 默认模型配置
const defaultModels: ModelConfig[] = [
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com', logo: chatgptLogo, enabled: true },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app', logo: geminiLogo, enabled: true },
  { id: 'grok', name: 'Grok', url: 'https://grok.com', logo: grokLogo, enabled: true },
  { id: 'claude', name: 'Claude', url: 'https://claude.ai', logo: claudeLogo, enabled: false },
  { id: 'perplexity', name: 'Perplexity', url: 'https://www.perplexity.ai/', logo: perplexityLogo, enabled: false },
  { id: 'arena', name: 'Arena', url: 'https://arena.ai/', logo: arenaLogo, enabled: false },
  { id: 'doubao', name: '豆包', url: 'https://www.doubao.com/chat', logo: doubaoLogo, enabled: false },
  { id: 'yuanbao', name: '元宝', url: 'https://yuanbao.tencent.com/chat', logo: yuanbaoLogo, enabled: false },
  { id: 'qwen', name: '千问', url: 'https://tongyi.aliyun.com/qianwen', logo: qwenLogo, enabled: false },
  { id: 'deepseek', name: 'DeepSeek', url: 'https://chat.deepseek.com', logo: deepseekLogo, enabled: false },
  { id: 'kimi', name: 'Kimi', url: 'https://kimi.moonshot.cn', logo: kimiLogo, enabled: false },
  { id: 'chatglm', name: '智谱清言', url: 'https://chatglm.cn/main/alltoolsdetail?lang=zh', logo: chatglmLogo, enabled: false },
  { id: 'yiyan', name: '文心一言', url: 'https://chat.baidu.com/', logo: yiyanLogo, enabled: false },
  { id: 'agentmore', name: 'AgentMore', url: 'https://agentmore.chatglm.cn/partners/add', logo: chatglmLogo, enabled: true }
]

export const DEFAULT_MODEL_ORDER = defaultModels.map(m => m.id)


// 创建状态存储
export const useAppStore = create<AppState>((set, get) => ({
  multiAiSlots: ['chatgpt', 'gemini', 'grok', 'claude'],
  setMultiAiSlots: (slots) => set(() => {
    if (window.api?.storeSet) window.api.storeSet('multiAiSlots', slots)
    return { multiAiSlots: slots }
  }),

  multiAiDisplayMode: 'three',
  displayMode: 'three',
  setDisplayMode: (mode) => {
    set({ displayMode: mode, multiAiDisplayMode: mode, paneRatios: null })
    if (window.api?.storeSet) {
      window.api.storeSet('displayMode', mode)
      window.api.storeSet('multiAiDisplayMode', mode)
    }
  },

  paneRatios: null,
  setPaneRatios: (ratios) => set({ paneRatios: ratios }),
  resetPaneRatios: () => set({ paneRatios: null }),

  models: defaultModels,
  updateModel: (id, config) => set((state) => ({
    models: state.models.map((model) => model.id === id ? { ...model, ...config } : model)
  })),
  toggleModel: (id) => set((state) => {
    const newModels = state.models.map((model) => model.id === id ? { ...model, enabled: !model.enabled } : model)
    if (window.api?.storeSet) window.api.storeSet('models', newModels)
    return { models: newModels }
  }),
  reorderModels: (newOrder: string[]) => set((state) => {
    const modelMap = new Map(state.models.map(m => [m.id, m]))
    const reorderedModels = newOrder.map(id => modelMap.get(id)).filter(Boolean) as ModelConfig[]
    state.models.forEach(model => { if (!newOrder.includes(model.id)) reorderedModels.push(model) })
    if (window.api?.storeSet) window.api.storeSet('models', reorderedModels)
    return { models: reorderedModels }
  }),
  swapModelInSlot: (slotIndex: number, newModelId: string) => set((state) => {
    const newSlots = [...state.multiAiSlots]
    const existingIndex = newSlots.findIndex(id => id === newModelId)
    if (existingIndex !== -1 && existingIndex !== slotIndex) {
      // 模型已在其他槽位，执行对调
      const oldModelId = newSlots[slotIndex]
      newSlots[existingIndex] = oldModelId
      newSlots[slotIndex] = newModelId
    } else {
      newSlots[slotIndex] = newModelId
    }
    if (window.api?.storeSet) window.api.storeSet('multiAiSlots', newSlots)
    return { multiAiSlots: newSlots }
  }),

  webviewRefs: new Map(),
  activeWebviewTimes: new Map(),
  isMainWindowVisible: true,
  setMainWindowVisible: (visible) => set({ isMainWindowVisible: visible }),
  markWebviewActive: (modelId) => { get().activeWebviewTimes.set(modelId, Date.now()) },
  enforceWebviewCapacity: async () => {
    const state = get()
    // 活动任务判断：发送中 / 上传文件进行中
    if (state.isSending || state.isUploading) {
      console.log('[appStore] 活动任务运行中，不执行容量强制淘汰')
      return
    }

    const activeRefs = new Map<string, WebviewCardRef>()
    for (const [key, ref] of state.webviewRefs.entries()) {
      if (key.startsWith('slot-')) continue
      if (ref && typeof ref.isHibernated === 'function' && !ref.isHibernated()) {
        activeRefs.set(key, ref)
      }
    }
    if (activeRefs.size <= 8) return

    const candidates: { modelId: string; ref: WebviewCardRef; activeTime: number }[] = []
    for (const [modelId, ref] of activeRefs.entries()) {
      const isExempt = state.isMainWindowVisible && state.activeModels.some(m => m.id === modelId)
      if (isExempt) continue
      const activeTime = state.activeWebviewTimes.get(modelId) || 0
      candidates.push({ modelId, ref, activeTime })
    }
    if (candidates.length === 0) return

    candidates.sort((a, b) => a.activeTime - b.activeTime)
    const toEvict = candidates[0]
    console.log(`[appStore] Webview 存活数 (${activeRefs.size}) 超过 8 个，强制淘汰最久未活跃 Webview: ${toEvict.modelId}`)

    const result = await toEvict.ref.suspend()
    if (result.success) {
      state.activeWebviewTimes.delete(toEvict.modelId)
    } else {
      console.warn(`[appStore] 强制淘汰失败: ${toEvict.modelId}`, result.error)
    }
  },
  registerWebviewRef: (id, ref) => get().webviewRefs.set(id, ref),
  unregisterWebviewRef: (id, ref) => {
    if (get().webviewRefs.get(id) === ref) {
      get().webviewRefs.delete(id)
      get().activeWebviewTimes.delete(id)
    }
  },

  isSending: false,
  lastSendResults: [],
  textInserted: false,
  setTextInserted: (inserted: boolean) => set({ textInserted: inserted }),
  activeModels: [],
  setActiveModels: (models: ModelConfig[]) => set({ activeModels: models }),
  isNewSession: true,
  chatSessionVersion: Date.now(),
  setNewSession: (isNew: boolean) => {
    set({ isNewSession: isNew })
    if (isNew) set({ activeModels: [], textInserted: false, chatSessionVersion: Date.now() })
  },

  insertTextToAll: async (message: string): Promise<SendResult[]> => {
    const state = get()
    const { models, webviewRefs, displayMode, multiAiSlots } = state
    const isSessionActive = !state.isNewSession || state.textInserted
    const targetModels = isSessionActive && state.activeModels.length > 0
      ? state.activeModels
      : getDisplayedModels(models, displayMode, multiAiSlots)
    if (state.activeModels.length === 0) state.setActiveModels(targetModels)
    const insertPromises = targetModels.map(async (model, index) => {
      const webviewRef = webviewRefs.get(`slot-${index}`) || webviewRefs.get(model.id)
      if (!webviewRef) return { modelId: model.id, success: false, error: 'Webview 未注册' }
      try {
        const result = await webviewRef.insertText(message)
        return { modelId: model.id, success: result.success, error: result.error }
      } catch (error) {
        return { modelId: model.id, success: false, error: String(error) }
      }
    })
    const insertResults = await Promise.all(insertPromises)
    const successCount = insertResults.filter((r) => r.success).length
    set({ textInserted: successCount > 0 })
    return insertResults
  },

  clearInputToAll: async (): Promise<SendResult[]> => {
    const { models, webviewRefs, displayMode, multiAiSlots } = get()
    const displayedModels = getDisplayedModels(models, displayMode, multiAiSlots)
    const clearPromises = displayedModels.map(async (model, index) => {
      const webviewRef = webviewRefs.get(`slot-${index}`) || webviewRefs.get(model.id)
      if (!webviewRef) return { modelId: model.id, success: false, error: 'Webview 未注册' }
      try {
        const result = await webviewRef.clearInput()
        return { modelId: model.id, success: result.success, error: result.error }
      } catch (error) {
        return { modelId: model.id, success: false, error: String(error) }
      }
    })
    const clearResults = await Promise.all(clearPromises)
    set({ textInserted: false })
    return clearResults
  },

  sendMessageToAll: async (message: string): Promise<SendResult[]> => {
    const state = get()
    const { models, webviewRefs, displayMode, multiAiSlots } = state
    set({ isSending: true, lastSendResults: [] })
    const isSessionActive = !state.isNewSession || state.textInserted
    const targetModels = isSessionActive && state.activeModels.length > 0
      ? state.activeModels
      : getDisplayedModels(models, displayMode, multiAiSlots)
    if (state.activeModels.length === 0) state.setActiveModels(targetModels)

    const sendPromises = targetModels.map(async (model, index) => {
      const webviewRef = webviewRefs.get(`slot-${index}`) || webviewRefs.get(model.id)
      if (!webviewRef) return { modelId: model.id, success: false, error: 'Webview 未注册' }
      try {
        const result = await webviewRef.sendMessage(message)
        return { modelId: model.id, success: result.success, error: result.error }
      } catch (error) {
        return { modelId: model.id, success: false, error: String(error) }
      }
    })
    const results = await Promise.all(sendPromises)
    set({ isSending: false, lastSendResults: results })
    return results
  },

  isUploading: false,
  uploadProgress: {},
  uploadFileToAll: async (fileData: FileUploadData): Promise<SendResult[]> => {
    const { models, webviewRefs, displayMode, multiAiSlots } = get()
    const displayedModels = getDisplayedModels(models, displayMode, multiAiSlots)
    const initialProgress: Record<string, 'pending' | 'uploading' | 'success' | 'error'> = {}
    displayedModels.forEach((model) => { initialProgress[model.id] = 'pending' })
    set({ isUploading: true, uploadProgress: initialProgress })
    const uploadPromises = displayedModels.map(async (model, index) => {
      const webviewRef = webviewRefs.get(`slot-${index}`) || webviewRefs.get(model.id)
      if (!webviewRef) return { modelId: model.id, success: false, error: 'Webview 未注册' }
      try {
        set((state) => ({ uploadProgress: { ...state.uploadProgress, [model.id]: 'uploading' } }))
        const result = await webviewRef.uploadFile(fileData)
        set((state) => ({ uploadProgress: { ...state.uploadProgress, [model.id]: result.success ? 'success' : 'error' } }))
        return { modelId: model.id, success: result.success, error: result.error }
      } catch (error) {
        set((state) => ({ uploadProgress: { ...state.uploadProgress, [model.id]: 'error' } }))
        return { modelId: model.id, success: false, error: String(error) }
      }
    })
    const uploadResults = await Promise.all(uploadPromises)
    set({ isUploading: false })
    return uploadResults
  }
}))

// 初始化：从本地存储加载配置
export async function initializeStore(): Promise<void> {
  if (typeof window === 'undefined' || !window.api) return

  try {
    const storedDisplayMode = await window.api.storeGet('displayMode') as DisplayMode | undefined
    const storedMultiAiDisplayMode = await window.api.storeGet('multiAiDisplayMode') as DisplayMode | undefined
    const storedMultiAiSlots = await window.api.storeGet('multiAiSlots') as string[] | undefined

    if (storedDisplayMode) useAppStore.setState({ displayMode: storedDisplayMode })
    if (storedMultiAiDisplayMode) useAppStore.setState({ multiAiDisplayMode: storedMultiAiDisplayMode })
    if (storedMultiAiSlots && Array.isArray(storedMultiAiSlots)) {
      useAppStore.setState({ multiAiSlots: storedMultiAiSlots })
    }

    // 同时加载 storedModels 和 geminiAccountUrl，合并成一次 setState
    // 避免两次 setState({ models }) 导致 webview src 中途变化而白屏
    const [storedModels, geminiAccountUrl] = await Promise.all([
      window.api.storeGet('models') as Promise<ModelConfig[] | undefined>,
      window.api.storeGet('geminiAccountUrl') as Promise<string | undefined>
    ])

    let finalModels: ModelConfig[] | null = null
    if (storedModels) {
      const mergedModels: ModelConfig[] = []
      const storedModelMap = new Map(storedModels.map(m => [m.id, m]))
      // 强制使用 defaultModels 的顺序，只从 storedModels 继承 enabled 等持久化状态
      defaultModels.forEach(defaultModel => {
        const storedModel = storedModelMap.get(defaultModel.id)
        if (storedModel) {
          mergedModels.push({ ...defaultModel, enabled: storedModel.enabled })
        } else {
          mergedModels.push(defaultModel)
        }
      })
      finalModels = mergedModels
    }

    if (geminiAccountUrl) {
      console.log('[AppStore] 加载保存的 Gemini 账号 URL:', geminiAccountUrl)
      const base = finalModels ?? defaultModels
      finalModels = base.map(m => m.id === 'gemini' ? { ...m, url: geminiAccountUrl } : m)
    }

    if (finalModels) {
      useAppStore.setState({ models: finalModels })
    }

    if (window.api?.onGeminiAccountSwitched) {
      window.api.onGeminiAccountSwitched((url: string) => {
        console.log('[AppStore] 收到 Gemini 账号切换通知，保存 URL:', url)
        if (window.api?.storeSet) {
          window.api.storeSet('geminiAccountUrl', url)
        }
        const currentModels = useAppStore.getState().models
        const updatedModels = currentModels.map(m => m.id === 'gemini' ? { ...m, url } : m)
        useAppStore.setState({ models: updatedModels })
      })
    }
  } catch (error) {
    console.error('初始化 store 失败:', error)
  }
}
