import React from 'react'
import ReactDOM from 'react-dom/client'
// HashRouter (URLs like /#/machinery) so deep links never 404 on GitHub Pages —
// same choice as MachTrek.
import { HashRouter } from 'react-router-dom'
// First: what the linking system handed over (company, location, language) is in place before the app reads it
import './lib/linkIn.js'
import App from './App.jsx'
import './index.css'
import { AuthProvider } from './auth/AuthContext.jsx'
import { registerOfflineWorker } from './lib/outbox.ts'
import { startMachineryOutbox } from './lib/offline.js'

// Opens with no signal (last data kept on the phone); forms saved offline are sent when the signal is back
registerOfflineWorker()
startMachineryOutbox()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <HashRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </HashRouter>
  </React.StrictMode>
)
