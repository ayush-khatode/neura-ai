import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ConvexProvider, ConvexReactClient } from 'convex/react'
import App from './App'
import './style.css'

const url = import.meta.env.VITE_CONVEX_URL
const root = createRoot(document.getElementById('root')!)
if (!url) root.render(<p>Connect a Convex deployment and restart Vite to open the workspace.</p>)
else {
  const client = new ConvexReactClient(url)
  root.render(
    <StrictMode>
      <ConvexProvider client={client}>
        <App />
      </ConvexProvider>
    </StrictMode>,
  )
}
