import '@fontsource-variable/space-grotesk/wght.css'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-sans/latin-700.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'
import './landing.css'
import './library.css'
import './wizard.css'

createRoot(document.getElementById('root')!).render(<App />)
