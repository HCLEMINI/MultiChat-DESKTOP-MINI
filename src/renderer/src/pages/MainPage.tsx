import { type CSSProperties, type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState, useCallback } from 'react'
import WebviewCard, { WebviewCardRef } from '../components/WebviewCard'
import ControlBar from '../components/ControlBar'
import { useAppStore, getDisplayedModels, ModelConfig } from '../store/appStore'

interface MainPageProps {
  isActive: boolean
}

/**
 * 主页面组件
 * 包含 Webview 卡片网格与休眠调度
 */
function MainPage({ isActive }: MainPageProps): JSX.Element {
  const [containerWidth, setContainerWidth] = useState(0)
  const [isResizing, setIsResizing] = useState(false)
  const [suppressPaneTransition, setSuppressPaneTransition] = useState(false)

  const availableModels = useAppStore((state) => state.models)
  const displayMode = useAppStore((state) => state.displayMode)
  const multiAiSlots = useAppStore((state) => state.multiAiSlots)
  const paneRatios = useAppStore((state) => state.paneRatios)
  const setPaneRatios = useAppStore((state) => state.setPaneRatios)
  const resetPaneRatios = useAppStore((state) => state.resetPaneRatios)

  const containerRef = useRef<HTMLDivElement>(null)
  const paneRatiosRef = useRef<number[] | null>(null)
  const dragRef = useRef<{
    gutterIndex: number
    pointerId: number
    startX: number
    startLeftPx: number
    startRightPx: number
    availableWidth: number
    minPaneWidthPx: number
    paneCount: number
  } | null>(null)

  // ── 休眠调度器状态（片段 B）──
  // R1: 主页面切换模型后，被切走的旧模型 30 秒后真卸载（D1）
  const HIBERNATE_DELAY_MS = 30 * 1000 // 30 秒
  // R4: 主窗口关闭(托盘隐藏)后，显示中的模型 5 分钟后休眠（片段 B'）
  const HIBERNATE_DELAY_HIDE_MS = 5 * 60 * 1000 // 5 分钟
  // 各模型的休眠倒计时定时器；key = model.id
  const hibernateTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  // 跟踪上一轮显示的模型 id，用于判定「被切走」启动倒计时 vs「仍显示」保持唤醒
  const prevDisplayedIdsRef = useRef<string[]>([])

  // 槽位 ref 回调缓存：key = `${slotIndex}-${modelId}`
  // 跟踪 lastRef 以便模型切换时正确注销旧 ref（store.unregisterWebviewRef 依赖 ref 身份）
  const slotRefCallbacks = useRef<Record<string, (ref: WebviewCardRef | null) => void>>({})
  const getSlotRefCallback = useCallback((slotIndex: number, modelId: string) => {
    const key = `${slotIndex}-${modelId}`
    if (!slotRefCallbacks.current[key]) {
      let lastRef: WebviewCardRef | null = null
      slotRefCallbacks.current[key] = (ref: WebviewCardRef | null) => {
        const state = useAppStore.getState()
        if (ref) {
          lastRef = ref
          state.registerWebviewRef(`slot-${slotIndex}`, ref)
          state.registerWebviewRef(modelId, ref)
        } else {
          if (lastRef) {
            state.unregisterWebviewRef(`slot-${slotIndex}`, lastRef)
            state.unregisterWebviewRef(modelId, lastRef)
          }
          lastRef = null
        }
      }
    }
    return slotRefCallbacks.current[key]
  }, [])

  // 追踪主窗口是否可见，以便在窗口隐藏时允许模型休眠
  const isWindowVisibleRef = useRef<boolean>(true)
  // 追踪当前页面是否激活
  const isActiveRef = useRef<boolean>(isActive)
  useEffect(() => {
    isActiveRef.current = isActive
  }, [isActive])

  // ── 休眠调度器（片段 B）──
  // 清理某模型的休眠倒计时
  const clearHibernateTimer = useCallback((modelId: string) => {
    const timer = hibernateTimersRef.current.get(modelId)
    if (timer) {
      clearTimeout(timer)
      hibernateTimersRef.current.delete(modelId)
    }
  }, [])

  // 执行休眠：白名单检查通过后调用 ref.suspend()（D1 真卸载）
  const executeHibernate = useCallback(async (modelId: string) => {
    const state = useAppStore.getState()

    // 活动任务判断：发送中、上传文件进行中
    const isTaskRunning = state.isSending || state.isUploading

    if (isTaskRunning) {
      console.log(`[MainPage] 活动任务运行中，跳过休眠: ${modelId}`)
      return
    }

    // 只有在主窗口可见且当前页面激活时，才应用白名单保护：
    // 属于当前活跃会话的模型（避免后台被休眠导致漏收接下来的消息）。
    // 如果主窗口已隐藏（关闭至托盘）或切换到了其他页面，则允许它们休眠以释放内存。
    if (isWindowVisibleRef.current && isActiveRef.current) {
      if (state.activeModels.some(m => m.id === modelId)) {
        console.log(`[MainPage] 主窗口可见、页面激活且 ${modelId} 属于当前活跃会话，跳过休眠`)
        return
      }
    }

    const ref = state.webviewRefs.get(modelId)
    if (ref && !ref.isHibernated()) {
      console.log(`[MainPage] 休眠 webview: ${modelId}`)
      const result = await ref.suspend()
      if (result.success) {
        console.log(`[MainPage] ${modelId} 已休眠，保存 URL: ${result.savedUrl}`)
      } else {
        console.warn(`[MainPage] ${modelId} 休眠失败:`, result.error)
      }
    }
  }, [])

  // 调度休眠：delayMs 后执行（默认 30s；主窗口隐藏用 5min）
  const scheduleHibernate = useCallback((modelId: string, delayMs: number = HIBERNATE_DELAY_MS) => {
    clearHibernateTimer(modelId)
    const timer = setTimeout(() => {
      void executeHibernate(modelId)
    }, delayMs)
    hibernateTimersRef.current.set(modelId, timer)
    console.log(`[MainPage] ${modelId} 休眠倒计时启动: ${delayMs}ms`)
  }, [clearHibernateTimer, executeHibernate])

  // 唤醒 webview：清理倒计时并在确实休眠时 resume
  const wakeWebview = useCallback(async (modelId: string) => {
    clearHibernateTimer(modelId)
    const store = useAppStore.getState()
    const ref = store.webviewRefs.get(modelId)
    if (ref) {
      if (ref.isHibernated()) {
        console.log(`[MainPage] 唤醒 webview: ${modelId}`)
        const result = await ref.resume()
        if (result.success) {
          console.log(`[MainPage] ${modelId} 已唤醒`)
          store.markWebviewActive(modelId)
          void store.enforceWebviewCapacity()
        } else {
          console.warn(`[MainPage] ${modelId} 唤醒失败:`, result.error)
        }
      } else {
        store.markWebviewActive(modelId)
      }
    }
  }, [clearHibernateTimer])

  // 获取要显示的模型列表（受 displayMode 限制，决定可见槽数量）
  const displayedModels = useMemo(() => {
    return getDisplayedModels(availableModels, displayMode, multiAiSlots)
  }, [availableModels, displayMode, multiAiSlots])

  // 完整 4 槽位模型列表（不受 displayMode 限制）；用于保持已挂载 webview 的模型身份稳定，
  // 即便 displayMode 缩小（如四→二），多余槽位的 webview 仍保持挂载仅被 CSS 隐藏，
  // 避免 unmount 丢失会话；可见性由 getSlotWrapperStyle 控制。
  const slotModels = useMemo(() => {
    return getDisplayedModels(availableModels, 'four', multiAiSlots)
  }, [availableModels, multiAiSlots])

  // 镜像 ref，供 window-hidden / displayed-change 等闭包读到最新值而不入依赖
  const slotModelsRef = useRef<ModelConfig[]>(slotModels)
  useEffect(() => {
    slotModelsRef.current = slotModels
  }, [slotModels])

  // 跟踪曾挂载过的 Webview（按槽位 index）；一旦挂载便保留，仅靠 CSS 隐藏，避免丢失会话
  const [mountedWebviews, setMountedWebviews] = useState<Set<number>>(() => {
    const init = new Set<number>()
    for (let i = 0; i < displayedModels.length; i++) {
      init.add(i)
    }
    return init
  })

  useEffect(() => {
    setMountedWebviews((prev) => {
      const next = new Set(prev)
      let changed = false
      for (let i = 0; i < displayedModels.length; i++) {
        if (!next.has(i)) {
          next.add(i)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [displayedModels.length])

  // 跟踪每插槽 modelId 的变化：换模型时回收旧 (slotIndex-oldModelId) 的 ref 回调，
  // 避免 slotRefCallbacks.current 只增不减、陈旧 webview ref 无法 GC
  const prevSlotModelIds = useRef<string[]>([])
  useEffect(() => {
    const currentIds = slotModels.map(m => m?.id ?? '').filter(Boolean)
    const prev = prevSlotModelIds.current

    // 对每个插槽，若 modelId 变了，回收旧键
    currentIds.forEach((modelId, slotIndex) => {
      const oldId = prev[slotIndex]
      if (oldId && oldId !== modelId) {
        const oldKey = `${slotIndex}-${oldId}`
        const oldCb = slotRefCallbacks.current[oldKey]
        if (oldCb) {
          // 以 null 触发旧回调：unregister 旧 webview ref + 置空 lastRef
          oldCb(null)
          delete slotRefCallbacks.current[oldKey]
        }
      }
    })

    // 处理插槽数减少：prev 比 current 长的部分，回收所有旧键
    if (prev.length > currentIds.length) {
      for (let slotIndex = currentIds.length; slotIndex < prev.length; slotIndex++) {
        const oldId = prev[slotIndex]
        if (!oldId) continue
        const oldKey = `${slotIndex}-${oldId}`
        const oldCb = slotRefCallbacks.current[oldKey]
        if (oldCb) {
          oldCb(null)
          delete slotRefCallbacks.current[oldKey]
        }
      }
    }

    prevSlotModelIds.current = currentIds
  }, [slotModels])

  // ── 休眠调度触发（片段 B）──
  // 显示模型变化：新显示的唤醒，被切走的启动 30s 倒计时（R1）
  useEffect(() => {
    const currentIds = displayedModels.map(m => m.id)
    const prevIds = prevDisplayedIdsRef.current

    // 新显示的模型：唤醒（若曾休眠）
    for (const modelId of currentIds) {
      if (!prevIds.includes(modelId)) {
        void wakeWebview(modelId)
      } else {
        // 仍显示，保持唤醒、清掉倒计时
        clearHibernateTimer(modelId)
      }
    }
    // 不再显示的模型：启动 30s 休眠倒计时
    for (const modelId of prevIds) {
      if (!currentIds.includes(modelId)) {
        scheduleHibernate(modelId)
      }
    }

    prevDisplayedIdsRef.current = currentIds
  }, [displayedModels, scheduleHibernate, wakeWebview, clearHibernateTimer])

  // 页面激活态变化：切回主页面唤醒所有显示模型；切走启动倒计时
  useEffect(() => {
    if (isActive) {
      for (const model of displayedModels) {
        void wakeWebview(model.id)
      }
    } else {
      for (const model of displayedModels) {
        scheduleHibernate(model.id)
      }
    }
  }, [isActive, displayedModels, scheduleHibernate, wakeWebview])

  // 主窗口 hide/show 事件（片段 B'，决策 R4）：
  // 隐藏到托盘后 5 分钟休眠所有挂载模型；重新显示时立即唤醒。
  // 注意：必须读到「订阅时刻的」slotModels，故用 slotModelsRef 镜像避免闭包过期。
  useEffect(() => {
    const off = window.api.onWindowVisibility((visible) => {
      isWindowVisibleRef.current = visible
      const state = useAppStore.getState()
      state.setMainWindowVisible(visible)

      if (visible) {
        // 重新显示时：唤醒所有挂载的模型
        for (const model of slotModelsRef.current) {
          void wakeWebview(model.id)
        }
      } else {
        // 隐藏到托盘时：所有挂载模型投入 5 分钟休眠倒计时
        for (const model of slotModelsRef.current) {
          scheduleHibernate(model.id, HIBERNATE_DELAY_HIDE_MS)
        }
      }
    })
    return () => { off() }
  }, [scheduleHibernate, wakeWebview])

  // 组件卸载时清理所有休眠倒计时，避免卸载后仍触发 suspend
  useEffect(() => {
    return () => {
      for (const [, timer] of hibernateTimersRef.current.entries()) {
        clearTimeout(timer)
      }
      hibernateTimersRef.current.clear()
    }
  }, [])

  const gutterWidthPx = 16
  const MIN_PANE_WIDTH = 320

  // 优化UI：当四窗模式下，页面宽度不够时，不再出现田字格模式，允许左右溢出，通过滚动条滑动查看
  const useGridForFour = false

  const paneCount = useGridForFour ? 2 : displayedModels.length

  const availableWidth = useMemo(() => {
    if (paneCount <= 1) return 0
    const width = Math.max(0, containerWidth - (paneCount - 1) * gutterWidthPx)
    return width
  }, [containerWidth, paneCount])

  useEffect(() => {
    paneRatiosRef.current = paneRatios
  }, [paneRatios])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = (): void => setContainerWidth(el.clientWidth)
    update()
    const ro = new ResizeObserver(() => {
      if (!isActive) return
      update()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [isActive])

  useEffect(() => {
    if (!isActive) return
    const el = containerRef.current
    if (!el) return
    setSuppressPaneTransition(true)
    setContainerWidth(el.clientWidth)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => setSuppressPaneTransition(false))
    })
  }, [isActive])

  useEffect(() => {
    if (paneCount <= 1) {
      if (paneRatios && paneRatios.length > 0) resetPaneRatios()
      return
    }
    if (!paneRatios || paneRatios.length !== paneCount) {
      setPaneRatios(Array.from({ length: paneCount }, () => 1 / paneCount))
      return
    }
    const sum = paneRatios.reduce((acc, v) => acc + v, 0)
    if (!Number.isFinite(sum) || sum <= 0) {
      setPaneRatios(Array.from({ length: paneCount }, () => 1 / paneCount))
      return
    }
    if (Math.abs(sum - 1) > 0.001) {
      setPaneRatios(paneRatios.map((v) => v / sum))
    }
  }, [paneCount, paneRatios, resetPaneRatios, setPaneRatios])

  const handleGutterPointerDown = useCallback((gutterIndex: number) => (event: ReactPointerEvent<HTMLDivElement>) => {
    const ratios = paneRatiosRef.current
    if (!ratios || gutterIndex < 0 || gutterIndex >= ratios.length - 1) return
    const el = containerRef.current
    if (!el) return

    const rect = el.getBoundingClientRect()
    const paneCountNow = ratios.length
    const available = Math.max(0, rect.width - (paneCountNow - 1) * gutterWidthPx)
    if (available <= 0) return

    const startLeftPx = ratios[gutterIndex] * available
    const startRightPx = ratios[gutterIndex + 1] * available
    const totalPx = startLeftPx + startRightPx
    const mobileMinPx = 320
    const minPx = Math.min(mobileMinPx, Math.floor(totalPx / 2))

    dragRef.current = {
      gutterIndex,
      pointerId: event.pointerId,
      startX: event.clientX,
      startLeftPx,
      startRightPx,
      availableWidth: available,
      minPaneWidthPx: minPx,
      paneCount: paneCountNow
    }

    setIsResizing(true)
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }, [gutterWidthPx])

  const handleGutterPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return

    const ratios = paneRatiosRef.current
    if (!ratios || ratios.length !== drag.paneCount) return

    const deltaX = event.clientX - drag.startX
    const totalPx = drag.startLeftPx + drag.startRightPx

    let nextLeftPx = drag.startLeftPx + deltaX
    const minPx = drag.minPaneWidthPx
    const maxLeftPx = totalPx - minPx
    nextLeftPx = Math.max(minPx, Math.min(maxLeftPx, nextLeftPx))
    const nextRightPx = totalPx - nextLeftPx

    const nextRatios = [...ratios]
    nextRatios[drag.gutterIndex] = nextLeftPx / drag.availableWidth
    nextRatios[drag.gutterIndex + 1] = nextRightPx / drag.availableWidth
    setPaneRatios(nextRatios)
  }, [setPaneRatios])

  const handleGutterPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    setIsResizing(false)
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // pointer capture 可能已被释放，忽略错误
    }
  }, [])

  const columnWidths = useMemo(() => {
    const ratios = paneRatios || Array.from({ length: paneCount }, () => 1 / paneCount)
    return ratios.map((ratio) => availableWidth * ratio)
  }, [paneRatios, paneCount, availableWidth])

  const containerStyle = useMemo<CSSProperties>(() => {
    if (displayMode === 'one') {
      return {
        display: 'grid',
        gridTemplateColumns: '1fr',
        gridTemplateRows: '1fr',
        width: '100%',
        height: '100%'
      }
    }
    const widths = columnWidths
    if (useGridForFour) {
      return {
        display: 'grid',
        gridTemplateColumns: `${widths[0] ?? 0}px 16px ${widths[1] ?? 0}px`,
        gridTemplateRows: '1fr 1fr',
        rowGap: '1rem',
        width: '100%',
        height: '100%',
        transition: (isResizing || suppressPaneTransition || !isActive) ? 'none' : 'grid-template-columns 160ms ease'
      }
    }
    const cols: string[] = []
    for (let i = 0; i < displayedModels.length; i++) {
      if (i > 0) cols.push('16px')
      cols.push(`${widths[i] ?? 0}px`)
    }
    return {
      display: 'grid',
      gridTemplateColumns: cols.join(' '),
      gridTemplateRows: '1fr',
      width: '100%',
      minWidth: displayMode === 'four' ? `${4 * MIN_PANE_WIDTH + 3 * gutterWidthPx}px` : '100%',
      height: '100%',
      transition: (isResizing || suppressPaneTransition || !isActive) ? 'none' : 'grid-template-columns 160ms ease'
    }
  }, [displayMode, useGridForFour, columnWidths, displayedModels.length, isResizing, suppressPaneTransition, isActive])

  const getSlotWrapperStyle = useCallback((index: number): CSSProperties => {
    if (index >= displayedModels.length) {
      return {
        position: 'absolute',
        visibility: 'hidden',
        width: 0,
        height: 0,
        overflow: 'hidden',
        pointerEvents: 'none'
      }
    }
    if (useGridForFour) {
      const col = (index === 0 || index === 2) ? 1 : 3
      const row = (index === 0 || index === 1) ? 1 : 2
      return {
        gridColumn: `${col}`,
        gridRow: `${row}`,
        position: 'relative',
        visibility: 'visible',
        width: '100%',
        height: '100%',
        minWidth: 0,
        minHeight: 0
      }
    }
    const col = 2 * index + 1
    return {
      gridColumn: `${col}`,
      gridRow: '1',
      position: 'relative',
      visibility: 'visible',
      width: '100%',
      height: '100%',
      minWidth: 0,
      minHeight: 0
    }
  }, [displayedModels.length, useGridForFour])

  const getGutterWrapperStyle = useCallback((index: number): CSSProperties => {
    if (useGridForFour) {
      if (index === 0) {
        return {
          gridColumn: '2',
          gridRow: '1 / span 2',
          position: 'relative',
          visibility: 'visible',
          width: '16px',
          height: '100%'
        }
      }
      return {
        position: 'absolute',
        visibility: 'hidden',
        width: 0,
        height: 0,
        overflow: 'hidden',
        pointerEvents: 'none'
      }
    }
    if (index < displayedModels.length - 1) {
      const col = 2 * index + 2
      return {
        gridColumn: `${col}`,
        gridRow: '1',
        position: 'relative',
        visibility: 'visible',
        width: '16px',
        height: '100%'
      }
    }
    return {
      position: 'absolute',
      visibility: 'hidden',
      width: 0,
      height: 0,
      overflow: 'hidden',
      pointerEvents: 'none'
    }
  }, [useGridForFour, displayedModels.length])

  const renderLayoutChildren = () => {
    const children: JSX.Element[] = []
    for (let i = 0; i < 4; i++) {
      if (i > 0) {
        children.push(
          <div
            key={`gutter-${i - 1}`}
            className="relative flex items-stretch justify-center cursor-col-resize select-none"
            style={getGutterWrapperStyle(i - 1)}
            onPointerDown={handleGutterPointerDown(i - 1)}
            onPointerMove={handleGutterPointerMove}
            onPointerUp={handleGutterPointerUp}
            onPointerCancel={handleGutterPointerUp}
          >
            <div className="w-0.5 my-2 rounded-full bg-gray-100/60 transition-colors hover:bg-primary/60" />
          </div>
        )
      }
      const model = slotModels[i]
      const isMounted = mountedWebviews.has(i) && !!model
      children.push(
        <div key={`slot-wrapper-${i}`} style={getSlotWrapperStyle(i)}>
          {isMounted && (
            <WebviewCard
              key={`webview-${i}-${model!.id}`}
              ref={getSlotRefCallback(i, model!.id)}
              id={model!.id}
              name={model!.name}
              url={model!.url}
              logo={model!.logo}
              enabled={true}
              slotIndex={i}
            />
          )}
        </div>
      )
    }
    return children
  }

  return (
    <div className="flex flex-col h-full">
      {/* Webview 卡片区域的外层滚动容器，处理 padding 以防阴影被裁切 */}
      <div className="flex-grow min-h-0 overflow-auto px-4 pt-4 sm:px-6 sm:pt-6 pb-5">
        {/* 用于计算宽度和 CSS Grid 布局的内层无 padding 容器 */}
        <div ref={containerRef} style={containerStyle}>
          {renderLayoutChildren()}
        </div>
      </div>

      {/* 底部控制栏（单窗口模式下隐藏） */}
      {displayMode !== 'one' && (
        <div className="px-4 pb-4 sm:px-6 sm:pb-6 bg-transparent">
          <ControlBar />
        </div>
      )}

    </div>
  )
}

export default MainPage
