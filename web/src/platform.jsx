import { createContext, useContext, useMemo } from 'react'
import { api } from './api'

// Cada plataforma es un mundo aparte en el servidor: WhatsApp usa /api/* y las demás /api/<plataforma>/*.
// Los tabs piden `api` con usePlatform() en vez de importarlo, así el mismo tab sirve para las dos.
// Las rutas compartidas (usuarios, modelo, sesión del panel) siguen usando el `api` de ./api directo.
export const PLATFORMS = {
  whatsapp: { key: 'whatsapp', name: 'WhatsApp', prefix: '' },
  instagram: { key: 'instagram', name: 'Instagram', prefix: '/instagram' },
}

export const scopedApi = (prefix) => (path, method, body) => api(prefix + path, method, body)

const PlatformContext = createContext({ ...PLATFORMS.whatsapp, api })
export const PlatformProvider = ({ platform, children }) => {
  const value = useMemo(() => {
    const p = PLATFORMS[platform] ?? PLATFORMS.whatsapp
    return { ...p, api: scopedApi(p.prefix) }
  }, [platform])
  return <PlatformContext.Provider value={value}>{children}</PlatformContext.Provider>
}
export const usePlatform = () => useContext(PlatformContext)
