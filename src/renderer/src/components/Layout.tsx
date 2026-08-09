import { ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '../store/appStore'

interface LayoutProps {
  children: ReactNode
}

/**
 * 主布局组件
 * 包含主内容区域
 */
function Layout({ children }: LayoutProps): JSX.Element {
  const [menuVisible, setMenuVisible] = useState(false)
  const [menuX, setMenuX] = useState(0)
  const [menuY, setMenuY] = useState(0)
  const [menuItems, setMenuItems] = useState<Array<{ key: string; label: string; icon?: string; action: () => void }>>([])
  const [isWindowMaximized, setIsWindowMaximized] = useState(false)

  const { displayMode, setDisplayMode, resetPaneRatios, isNewSession, textInserted, activeModels } = useAppStore()
  const isFallbackDraggingRef = useRef(false)
  const dragFrameRef = useRef<number | null>(null)
  const dragMovePendingRef = useRef(false)

  useEffect(() => {
    if (window.api.platform === 'darwin') return

    const flushDragMove = () => {
      dragFrameRef.current = null
      dragMovePendingRef.current = false
      if (isFallbackDraggingRef.current) {
        window.api.windowDragMove()
      }
    }

    const handlePointerMove = (event: PointerEvent) => {
      if (isFallbackDraggingRef.current && (event.buttons & 1) === 0) {
        handlePointerEnd()
        return
      }
      if (!isFallbackDraggingRef.current || dragMovePendingRef.current) return
      dragMovePendingRef.current = true
      dragFrameRef.current = window.requestAnimationFrame(flushDragMove)
    }

    const handlePointerEnd = () => {
      if (!isFallbackDraggingRef.current) return
      isFallbackDraggingRef.current = false
      dragMovePendingRef.current = false
      if (dragFrameRef.current !== null) {
        window.cancelAnimationFrame(dragFrameRef.current)
        dragFrameRef.current = null
        window.api.windowDragMove()
      }
      window.api.windowDragEnd()
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerEnd)
    window.addEventListener('pointercancel', handlePointerEnd)
    window.addEventListener('lostpointercapture', handlePointerEnd)

    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerEnd)
      window.removeEventListener('pointercancel', handlePointerEnd)
      window.removeEventListener('lostpointercapture', handlePointerEnd)
      if (dragFrameRef.current !== null) {
        window.cancelAnimationFrame(dragFrameRef.current)
      }
      if (isFallbackDraggingRef.current) {
        window.api.windowDragEnd()
      }
      isFallbackDraggingRef.current = false
      dragMovePendingRef.current = false
      dragFrameRef.current = null
    }
  }, [])

  useEffect(() => {
    if (window.api.platform !== 'win32') return

    const updateMaximizedState = () => {
      const tolerance = 2
      setIsWindowMaximized(
        window.outerWidth >= window.screen.availWidth - tolerance
        && window.outerHeight >= window.screen.availHeight - tolerance
      )
    }

    updateMaximizedState()
    window.addEventListener('resize', updateMaximizedState)
    return () => window.removeEventListener('resize', updateMaximizedState)
  }, [])

  const isEditableEl = (el: HTMLElement | null): boolean => {
    if (!el) return false
    const tag = el.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return true
    return !!el.isContentEditable
  }

  // 创建复制 action（直接传入目标元素，避免闭包问题）
  const createCopyAction = (target: HTMLElement, selectionText: string) => async (): Promise<void> => {
    console.log('[Layout] 执行复制操作, selectionText:', selectionText?.substring(0, 30))
    // 优先使用选中的文本
    if (selectionText) {
      try {
        await navigator.clipboard.writeText(selectionText)
        console.log('[Layout] 复制选中文本成功')
        return
      } catch (err) {
        console.error('[Layout] 复制失败:', err)
      }
    }
    // 如果是输入框，复制输入框内容
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      const start = target.selectionStart ?? 0
      const end = target.selectionEnd ?? target.value.length
      const text = start !== end ? target.value.slice(start, end) : target.value
      if (text) {
        try {
          await navigator.clipboard.writeText(text)
          console.log('[Layout] 复制输入框内容成功')
        } catch (err) {
          console.error('[Layout] 复制失败:', err)
        }
      }
      return
    }
    // 复制元素的文本内容
    const text = target.innerText || target.textContent || ''
    if (text) {
      try {
        await navigator.clipboard.writeText(text)
        console.log('[Layout] 复制元素文本成功')
      } catch (err) {
        console.error('[Layout] 复制失败:', err)
      }
    }
  }

  // 创建粘贴 action（直接传入目标元素，避免闭包问题）
  const createPasteAction = (target: HTMLElement) => async (): Promise<void> => {
    console.log('[Layout] 执行粘贴操作, target:', target.tagName)
    try {
      const text = await navigator.clipboard.readText()
      if (!text) {
        console.log('[Layout] 剪贴板为空')
        return
      }
      console.log('[Layout] 剪贴板内容:', text.substring(0, 30))

      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        // 先让输入框获得焦点
        target.focus()
        const start = target.selectionStart ?? target.value.length
        const end = target.selectionEnd ?? target.value.length
        target.setRangeText(text, start, end, 'end')
        target.dispatchEvent(new Event('input', { bubbles: true }))
        console.log('[Layout] 粘贴到输入框成功')
        return
      }
      if (target.isContentEditable) {
        target.focus()
        document.execCommand('insertText', false, text)
        console.log('[Layout] 粘贴到 contenteditable 成功')
      }
    } catch (err) {
      console.error('[Layout] 粘贴失败:', err)
    }
  }

  useEffect(() => {
    const handler = (e: MouseEvent): void => {
      const target = e.target as HTMLElement
      const inWebview = !!target.closest('webview')
      if (inWebview) return
      e.preventDefault()
      const selectionText = window.getSelection()?.toString() || ''
      const editable = isEditableEl(target)
      const linkEl = target.closest('a') as HTMLAnchorElement | null
      const items: Array<{ key: string; label: string; icon?: string; action: () => void }> = []
      if (selectionText || editable) {
        // 直接传入 target 和 selectionText，避免闭包问题
        items.push({ key: 'copy', label: '复制', icon: 'content_copy', action: createCopyAction(target, selectionText) })
        if (editable) items.push({ key: 'paste', label: '粘贴', icon: 'content_paste', action: createPasteAction(target) })
      }
      if (linkEl?.href) {
        items.push({ key: 'copy_link', label: '复制链接', icon: 'link', action: () => { navigator.clipboard.writeText(linkEl.href) } })
      }
      if (!items.length) {
        setMenuVisible(false)
        return
      }
      const menuWidth = 180
      const menuHeight = 44 * items.length
      const x = Math.min(e.clientX, window.innerWidth - menuWidth - 8)
      const y = Math.min(e.clientY, window.innerHeight - menuHeight - 8)
      setMenuItems(items)
      setMenuX(x)
      setMenuY(y)
      setMenuVisible(true)
    }
    const close = (): void => setMenuVisible(false)
    document.addEventListener('contextmenu', handler)
    document.addEventListener('mousedown', close)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('contextmenu', handler)
      document.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
    }
  }, [])

  useEffect(() => {
    console.log('[Layout] 初始化 themed-contextmenu 监听器, electron:', !!window.electron)

    const sub = (event: any, payload: {
      x: number; y: number; selectionText?: string; isEditable?: boolean; linkURL?: string; srcURL?: string; hasImageContents?: boolean; mediaType?: string; wcId: number
    }): void => {
      console.log('[Layout] 收到 themed-contextmenu 事件:', payload)
      const items: Array<{ key: string; label: string; icon?: string; action: () => void }> = []
      const editable = !!payload.isEditable
      const hasSelection = !!payload.selectionText
      if (hasSelection || editable) {
        items.push({
          key: 'copy', label: '复制', icon: 'content_copy', action: async () => {
            // 直接使用已捕获的选中文本写入剪贴板，这是最可靠的方式
            if (payload.selectionText) {
              try {
                await navigator.clipboard.writeText(payload.selectionText)
                console.log('[Layout] 复制成功')
              } catch (err) {
                console.error('[Layout] 复制失败:', err)
              }
            }
          }
        })
        if (editable) {
          items.push({
            key: 'paste', label: '粘贴', icon: 'content_paste', action: async () => {
              try {
                // 读取剪贴板内容
                const clipText = await navigator.clipboard.readText()
                if (!clipText) {
                  console.log('[Layout] 剪贴板为空')
                  return
                }

                // 请求主进程执行粘贴
                console.log('[Layout] 请求主进程执行粘贴, wcId:', payload.wcId)
                await window.electron?.ipcRenderer?.invoke('perform-contextmenu-action', { wcId: payload.wcId, action: 'paste' })
              } catch (err) {
                console.error('[Layout] 粘贴失败:', err)
              }
            }
          })
        }
      }
      if (payload.linkURL) {
        items.push({ key: 'copy_link', label: '复制链接', icon: 'link', action: () => { navigator.clipboard.writeText(payload.linkURL as string) } })
      }
      if (payload.srcURL && (payload.mediaType === 'image' || payload.hasImageContents)) {
        items.push({
          key: 'save_image', label: '图片另存为...', icon: 'download', action: () => {
            window.electron?.ipcRenderer?.invoke('perform-contextmenu-action', { wcId: payload.wcId, action: 'save-image', data: { url: payload.srcURL } })
          }
        })
      }
      if (!items.length) return
      const menuWidth = 180
      const menuHeight = 44 * items.length
      const x = Math.min(payload.x, window.innerWidth - menuWidth - 8)
      const y = Math.min(payload.y, window.innerHeight - menuHeight - 8)
      setMenuItems(items)
      setMenuX(x)
      setMenuY(y)
      setMenuVisible(true)
    }
    window.electron?.ipcRenderer?.on('themed-contextmenu', sub)
    return () => {
      window.electron?.ipcRenderer?.removeListener('themed-contextmenu', sub)
    }
  }, [])

  const menu = useMemo(() => (
    menuVisible ? (
      <div
        className="fixed z-50"
        style={{ left: menuX, top: menuY }}
        onMouseDown={(e) => e.stopPropagation()} // 阻止冒泡，防止触发 document 的 mousedown 关闭菜单
      >
        <div className="min-w-[60px] rounded-xl bg-sidebar/95 backdrop-blur-sm border border-gray-200 shadow-float overflow-hidden">
          {menuItems.map((item) => (
            <button
              key={item.key}
              onMouseDown={(e) => {
                e.stopPropagation()
                e.preventDefault()
                console.log('[Layout] 菜单按钮被点击:', item.key)
                setMenuVisible(false)
                item.action()
              }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-text-primary hover:text-primary hover:bg-gray-100 focus:outline-none"
            >
              <span className="material-symbols-outlined text-base text-text-secondary">{item.icon || ''}</span>
              <span className="flex-1 text-left">{item.label}</span>
            </button>
          ))}
        </div>
      </div>
    ) : null
  ), [menuVisible, menuX, menuY, menuItems])

  return (
    <div className="flex flex-col h-screen bg-transparent">
      {/* 自定义标题栏 */}
      <div 
        className={`${window.api.platform === 'darwin' ? 'mac-titlebar' : ''} relative h-[38px] w-full shrink-0 grid items-center px-4 drag-region`}
        style={{ gridTemplateColumns: '1fr auto 1fr' }}
        onPointerDown={(event) => {
          if (window.api.platform === 'darwin' || event.button !== 0 || isFallbackDraggingRef.current) return
          const target = event.target as HTMLElement
          if (target.closest('.no-drag, button, a, input, select, textarea')) return

          // Windows/Linux 由 PointerCapture + IPC 负责拖动；macOS 使用原生 app-region。
          isFallbackDraggingRef.current = true
          event.currentTarget.setPointerCapture(event.pointerId)
          window.api.windowDragStart()
        }}
        onDoubleClick={(event) => {
          if (window.api.platform !== 'win32') return
          const target = event.target as HTMLElement
          if (target.closest('.no-drag, button, a, input, select, textarea')) return
          window.api.maximizeWindow()
        }}
      >
        <div className="relative z-10 flex items-center gap-3 select-none drag-region h-full" />

        {/* 居中的窗口布局控件 */}
        <div className="relative z-10 flex justify-center drag-region h-full items-center">
          <div
            className="flex items-center p-[2px] gap-[2px] glass-panel shadow-soft rounded-full transition-opacity no-drag"
            title="切换窗口数量"
          >
            {['one', 'two', 'three', 'four'].map(mode => {
              const isSessionActive = !isNewSession || textInserted
              let isDisabled = false
              if (isSessionActive && activeModels.length > 0) {
                const modeCount = mode === 'one' ? 1 : mode === 'two' ? 2 : mode === 'three' ? 3 : 4
                if (modeCount > activeModels.length) {
                  isDisabled = true
                }
              }
              return (
              <button
                key={mode}
                type="button"
                disabled={isDisabled}
                title={isDisabled ? `当前会话锁定了 ${activeModels.length} 个模型，无法增加窗口` : ''}
                onClick={() => {
                  setDisplayMode(mode as any)
                  resetPaneRatios()
                }}
                className={`w-8 h-[22px] flex flex-col items-center justify-center rounded-full transition-all duration-200 border ${displayMode === mode
                    ? 'bg-blue-50/80 text-primary border-blue-200 shadow-sm'
                    : isDisabled ? 'opacity-30 cursor-not-allowed border-transparent text-text-secondary' : 'border-transparent text-text-secondary hover:text-primary hover:bg-white/50'
                  }`}
              >
                <div className={`w-[18px] h-2.5 border-[1.5px] border-current rounded-[2px] ${mode === 'four' ? 'grid grid-cols-2 grid-rows-2' : mode === 'two' ? 'flex' : mode === 'three' ? 'flex' : ''}`}>
                  {mode === 'two' && <><div className="flex-1 border-r-[1.5px] border-current" /><div className="flex-1" /></>}
                  {mode === 'three' && <><div className="flex-1 border-r-[1.5px] border-current" /><div className="flex-1 border-r-[1.5px] border-current" /><div className="flex-1" /></>}
                  {mode === 'four' && <><div className="border-r-[1.5px] border-b-[1.5px] border-current" /><div className="border-b-[1.5px] border-current" /><div className="border-r-[1.5px] border-current" /><div /></>}
                </div>
              </button>
            )})}
          </div>
        </div>
        
        {window.api.platform === 'win32' ? (
          <div className="relative z-20 -mr-4 flex h-full min-w-[138px] items-stretch justify-end drag-region">
            <button
              type="button"
              aria-label="最小化窗口"
              title="最小化"
              onClick={() => window.api.minimizeWindow()}
              className="flex w-[46px] items-center justify-center text-text-secondary transition-colors hover:bg-black/10 hover:text-text-primary"
            >
              <span className="material-symbols-outlined text-[17px]">remove</span>
            </button>
            <button
              type="button"
              aria-label={isWindowMaximized ? '还原窗口' : '最大化窗口'}
              title={isWindowMaximized ? '还原' : '最大化'}
              onClick={() => window.api.maximizeWindow()}
              className="flex w-[46px] items-center justify-center text-text-secondary transition-colors hover:bg-black/10 hover:text-text-primary"
            >
              <span className="material-symbols-outlined text-[16px]">
                {isWindowMaximized ? 'filter_none' : 'crop_square'}
              </span>
            </button>
            <button
              type="button"
              aria-label="关闭窗口"
              title="关闭"
              onClick={() => window.api.closeWindow()}
              className="flex w-[46px] items-center justify-center text-text-secondary transition-colors hover:bg-red-500 hover:text-white"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
        ) : (
          <div className="relative z-10 min-w-[120px] drag-region h-full" />
        )}
      </div>
      <main className="flex-1 overflow-hidden">
        {children}
      </main>
      {menu}
    </div>
  )
}

export default Layout
