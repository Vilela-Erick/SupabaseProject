const exampleDetails = [
  { id: 'tienda', title: 'Tienda online', alt: 'Catálogo de plantas con filtros y tarjetas de producto' },
  { id: 'dashboard', title: 'Dashboard administrativo', alt: 'Panel de ventas con indicadores, gráfico y tabla de pedidos' },
  { id: 'reservas', title: 'Sistema de reservas', alt: 'Calendario para reservar una sala y selector de horarios' },
] as const

export const examples = exampleDetails.map(example => ({
  ...example,
  image: `${import.meta.env.BASE_URL}examples/${example.id}.png`,
}))

export type InterfaceExample = typeof examples[number]
