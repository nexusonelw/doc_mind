import { useState, useEffect } from 'react'
import './LoginPage.css'

interface LoginPageProps {
  onLogin: () => void
}

function LoginPage({ onLogin }: LoginPageProps) {
  const [isRegister, setIsRegister] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(true)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)

  // 检查是否已登录
  useEffect(() => {
    checkLoginStatus()
  }, [])

  const checkLoginStatus = async () => {
    try {
      const result = await window.api.auth.checkStatus()
      if (result.isLoggedIn) {
        onLogin()
      }
    } catch (error) {
      console.log('Not logged in')
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!username.trim() || !password.trim()) {
      setError('请输入用户名和密码')
      return
    }

    if (isRegister && password !== confirmPassword) {
      setError('两次输入的密码不一致')
      return
    }

    if (password.length < 6) {
      setError('密码长度至少为6位')
      return
    }

    setLoading(true)

    try {
      let result
      if (isRegister) {
        result = await window.api.auth.register(username, password)
      } else {
        result = await window.api.auth.login(username, password, rememberMe)
      }

      if (result.success) {
        onLogin()
      } else {
        setError(result.error || '操作失败，请重试')
      }
    } catch (err) {
      setError('网络错误，请重试')
    } finally {
      setLoading(false)
    }
  }

  const toggleMode = () => {
    setIsRegister(!isRegister)
    setError('')
    setConfirmPassword('')
  }

  return (
    <div className="login-page">
      {/* 背景装饰 */}
      <div className="login-bg-decoration">
        <div className="bg-grid"></div>
        <div className="bg-gradient bg-gradient-1"></div>
        <div className="bg-gradient bg-gradient-2"></div>
      </div>

      <div className="login-container">
        {/* Logo区域 */}
        <div className="login-header">
          <div className="login-logo-container">
            <div className="login-logo">
              <svg viewBox="0 0 56 56" fill="none" xmlns="http://www.w3.org/2000/svg">
                {/* 文档图标 */}
                <rect x="6" y="8" width="44" height="40" rx="6" stroke="#000000" strokeWidth="3" fill="#FFFFFF"/>
                <rect x="6" y="8" width="44" height="40" rx="6" fill="#00BCD4" fillOpacity="0.1"/>
                {/* 页面折角 */}
                <path d="M38 8H50C52.2091 8 54 9.79086 54 12V20L50 16H38V8Z" fill="#00BCD4"/>
                {/* 文档内容线 */}
                <line x1="14" y1="26" x2="42" y2="26" stroke="#000000" strokeWidth="2.5" strokeLinecap="round"/>
                <line x1="14" y1="34" x2="34" y2="34" stroke="#000000" strokeWidth="2.5" strokeLinecap="round"/>
                <line x1="14" y1="42" x2="38" y2="42" stroke="#000000" strokeWidth="2.5" strokeLinecap="round"/>
                {/* 勾选标记 */}
                <circle cx="46" cy="44" r="10" fill="#FF6B6B" stroke="#000000" strokeWidth="2"/>
                <path d="M41 44L44 47L51 40" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <div className="login-title-group">
              <h1>DocMind</h1>
              <span className="login-version">v1.0</span>
            </div>
          </div>
          <p className="login-subtitle">本地智能知识库 · 基于 PaddleOCR-VL</p>
          
          {/* 装饰性注解 */}
          <div className="login-annotation">
            <span className="annotation-dot"></span>
            <span>支持 PDF/PPT/Word/图片 OCR 识别</span>
          </div>
        </div>

        {/* 登录/注册卡片 */}
        <div className="login-card">
          {/* 卡片角落装饰 */}
          <div className="card-corner card-corner-tl"></div>
          <div className="card-corner card-corner-tr"></div>
          <div className="card-corner card-corner-bl"></div>
          <div className="card-corner card-corner-br"></div>

          {/* 标签页切换 */}
          <div className="login-tabs">
            <button 
              className={`login-tab ${!isRegister ? 'active' : ''}`}
              onClick={() => setIsRegister(false)}
              type="button"
            >
              登录
            </button>
            <button 
              className={`login-tab ${isRegister ? 'active' : ''}`}
              onClick={() => setIsRegister(true)}
              type="button"
            >
              注册
            </button>
          </div>

          <form onSubmit={handleSubmit}>
            {/* 用户名输入 */}
            <div className="form-group">
              <label className="form-label">
                <span>用户名</span>
                <span className="label-annotation">USERNAME</span>
              </label>
              <div className="input-wrapper">
                <svg className="input-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <circle cx="12" cy="8" r="4" stroke="currentColor" strokeWidth="2"/>
                  <path d="M4 20c0-4 4-6 8-6s8 2 8 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
                </svg>
                <input
                  type="text"
                  className="input with-icon"
                  placeholder="请输入用户名"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  disabled={loading}
                />
              </div>
            </div>

            {/* 密码输入 */}
            <div className="form-group">
              <label className="form-label">
                <span>密码</span>
                <span className="label-annotation">PASSWORD</span>
              </label>
              <div className="input-wrapper">
                <svg className="input-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="2"/>
                  <path d="M8 11V7a4 4 0 118 0v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
                </svg>
                <input
                  type={showPassword ? "text" : "password"}
                  className="input with-icon"
                  placeholder={isRegister ? "请设置密码（至少6位）" : "请输入密码"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={isRegister ? "new-password" : "current-password"}
                  disabled={loading}
                />
                <button 
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? (
                    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                      <line x1="1" y1="1" x2="23" y2="23" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  )}
                </button>
              </div>
            </div>

            {/* 确认密码（仅注册时显示） */}
            {isRegister && (
              <div className="form-group animate-slideUp">
                <label className="form-label">
                  <span>确认密码</span>
                  <span className="label-annotation">CONFIRM</span>
                </label>
                <div className="input-wrapper">
                  <svg className="input-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                    <path d="M9 12l2 2 4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                  <input
                    type={showPassword ? "text" : "password"}
                    className="input with-icon"
                    placeholder="请再次输入密码"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    disabled={loading}
                  />
                </div>
              </div>
            )}

            {/* 记住我和忘记密码 */}
            {!isRegister && (
              <div className="form-group-inline">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    className="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    disabled={loading}
                  />
                  <span className="checkbox-custom"></span>
                  <span>记住我</span>
                </label>
                <a href="#" className="forgot-link" onClick={(e) => { e.preventDefault(); }}>
                  忘记密码?
                </a>
              </div>
            )}

            {/* 错误提示 */}
            {error && (
              <div className="error-message">
                <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2"/>
                  <line x1="12" y1="8" x2="12" y2="12" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
                  <circle cx="12" cy="16" r="1" fill="currentColor"/>
                </svg>
                <span>{error}</span>
              </div>
            )}

            {/* 提交按钮 */}
            <button 
              type="submit" 
              className={`btn-primary ${loading ? 'loading' : ''}`}
              disabled={loading}
            >
              {loading ? (
                <>
                  <span className="btn-spinner"></span>
                  <span>处理中...</span>
                </>
              ) : (
                <>
                  <span>{isRegister ? '创建账号' : '登录'}</span>
                  <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M5 12h14M12 5l7 7-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                </>
              )}
            </button>
          </form>

          {/* 分割线 */}
          <div className="divider">
            <span className="divider-text">或</span>
          </div>

          {/* 快捷登录/跳过 */}
          <div className="quick-actions">
            <button 
              type="button"
              className="btn-secondary"
              onClick={onLogin}
              disabled={loading}
            >
              <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M15 3h4a2 2 0 012 2v14a2 2 0 01-2 2h-4M10 17l5-5-5-5M15 12H3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
              <span>跳过登录，直接体验</span>
            </button>
          </div>
        </div>

        {/* 底部注解 */}
        <div className="login-footer">
          <div className="footer-annotation">
            <span className="annotation-line"></span>
            <span>本地数据存储，保护隐私安全</span>
          </div>
          <p className="footer-copyright">© 2024 DocMind. All rights reserved.</p>
        </div>
      </div>
    </div>
  )
}

export default LoginPage
