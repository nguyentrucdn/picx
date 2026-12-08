import './assets/main.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QuickView } from './components/QuickView'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QuickView />
  </StrictMode>
)
