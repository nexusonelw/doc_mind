import { useState, useEffect } from 'react'
import MainPage from './pages/MainPage'
import './styles/app.css'

function App() {
  const [isReady, setIsReady] = useState(false)

  useEffect(() => {
    // 初始化应用 - 无需登录，直接进入主界面
    const initApp = async () => {
      try {
        // 初始化设置服务
        await window.api.settings.initialize()
        setIsReady(true)
      } catch (error) {
        console.error('Failed to initialize app:', error)
        setIsReady(true) // 仍然启动，即使初始化失败
      }
    }
    
    initApp()
  }, [])

  if (!isReady) {
    return (
      <div className="app-loading">
        <div className="spinner"></div>
        <p>正在初始化 DocMind...</p>
      </div>
    )
  }

  // 直接进入主界面，无需登录
  return <MainPage />
}

export default App