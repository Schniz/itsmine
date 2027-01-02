import '@ui-sdk/core/layer.css'
import '@ui-sdk/core/web.css'
import './styles.css'
import { createRoot } from 'react-dom/client'
import AuthGate from './components/AuthGate'

const root = document.getElementById('root')
if (root) createRoot(root).render(<AuthGate />)
