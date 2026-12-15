import { format, isValid } from 'date-fns'
import { ptBR } from 'date-fns/locale'

/**
 * Parse a date-only string (YYYY-MM-DD) as local midnight.
 * new Date("YYYY-MM-DD") treats it as UTC midnight, causing D-1 in UTC- timezones (e.g. Brazil UTC-3).
 * Appending T00:00:00 forces JavaScript to use local time instead.
 */
export function parseLocalDate(dateStr: string): Date {
  return new Date(dateStr + 'T00:00:00')
}

/**
 * Data de hoje (YYYY-MM-DD) no fuso do dispositivo.
 * Não use new Date().toISOString() para isso: ele está em UTC e, à noite no
 * Brasil (após 21h, UTC-3), já devolve o dia seguinte.
 */
export function hojeLocal(): string {
  return format(new Date(), 'yyyy-MM-dd')
}

/**
 * Format a date to Brazilian format (DD/MM/YYYY)
 */
export function formatDate(date: Date | string): string {
  const dateObj = typeof date === 'string' ? parseLocalDate(date) : date
  if (!isValid(dateObj)) return ''
  return format(dateObj, 'dd/MM/yyyy', { locale: ptBR })
}

/**
 * Format a date to a readable format (Ex: 15 de janeiro de 2024)
 */
export function formatDateLong(date: Date | string): string {
  const dateObj = typeof date === 'string' ? parseLocalDate(date) : date
  if (!isValid(dateObj)) return ''
  return format(dateObj, "d 'de' MMMM 'de' yyyy", { locale: ptBR })
}

/**
 * Format a date to short month format (Ex: Jan 2024)
 */
export function formatMonthYear(date: Date | string): string {
  const dateObj = typeof date === 'string' ? parseLocalDate(date) : date
  if (!isValid(dateObj)) return ''
  return format(dateObj, 'MMM yyyy', { locale: ptBR })
}

/**
 * Get the current month and year
 */
export function getCurrentMonthYear(): string {
  return formatMonthYear(new Date())
}
