import { useState, useEffect } from 'react'
import Layout from './components/Layout'
import MainPage from './pages/MainPage'
import { initializeStore } from './store/appStore'

function MainApp(): JSX.Element {
  const [isInitialized, setIsInitialized] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 初始化应用状态
  useEffect(() => {
    const init = async () => {
      try {
        console.log('开始初始化...')
        await initializeStore()
        console.log('初始化完成')
      } catch (err) {
        console.error('Store 初始化失败:', err)
        setError(String(err))
      } finally {
        setIsInitialized(true)
      }
    }

    // 延迟执行，确保 DOM 和 API 准备好
    const timer = setTimeout(init, 100)

    return () => {
      clearTimeout(timer)
    }
  }, [isInitialized])

  // 初始化超时保护：超时后显示错误界面而非用未初始化状态渲染
  useEffect(() => {
    if (isInitialized) return
    const timeout = setTimeout(() => {
      if (!isInitialized) {
        console.warn('初始化超时，显示错误界面')
        setError('初始化超时，请点击重新加载')
      }
    }, 10000) // 放宽到 10 秒，冷启动磁盘 IO 可能较慢
    return () => clearTimeout(timeout)
  }, [isInitialized])

  // 显示错误状态
  if (error) {
    return (
      <Layout>
        <div className="flex items-center justify-center h-full">
          <div className="flex flex-col items-center gap-4 text-red-400">
            <p>初始化错误: {error}</p>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-gray-700 rounded hover:bg-gray-600"
            >
              重新加载
            </button>
          </div>
        </div>
      </Layout>
    )
  }

  // 显示加载状态
  if (!isInitialized) {
    return (
      <Layout>
        <div className="flex items-center justify-center h-full">
          <div className="flex flex-col items-center gap-4">
            <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin"></div>
            <p className="text-gray-400">正在加载...</p>
          </div>
        </div>
      </Layout>
    )
  }

  return (
    <Layout>
      <MainPage isActive />
    </Layout>
  )
}

export default function App(): JSX.Element {
  return <MainApp />
}
