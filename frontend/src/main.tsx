import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import I18nProvider from './i18n'
import ArabicKeyboard from './ArabicKeyboard'
import './settings.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <I18nProvider><App /><ArabicKeyboard /></I18nProvider>
  </React.StrictMode>,
)
