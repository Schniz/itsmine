import '@ui-sdk/core/layer.css'
import '@ui-sdk/core/web.css'
import './styles.css'
import { createRoot } from 'react-dom/client'
import App from './App'

const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
