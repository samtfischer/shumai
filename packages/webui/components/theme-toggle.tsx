import { Moon, Sun } from 'lucide-react'
import { useTheme } from './theme-provider'
import { Button } from './ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip'
import { m } from '@/ui/paraglide/messages.js'

interface ThemeToggleProps {
  className?: string
  size?: 'icon' | 'icon-sm' | 'icon-lg'
}

export function ThemeToggle({ className, size = 'icon' }: ThemeToggleProps) {
  const { resolvedTheme, toggleTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size={size}
            onClick={toggleTheme}
            className={`cursor-pointer transition-colors ${className || ''}`}
            aria-label={isDark ? m.light() : m.dark()}
          >
            {isDark ? (
              <Sun className="h-4 w-4 text-muted-foreground hover:text-foreground transition-transform hover:rotate-45" />
            ) : (
              <Moon className="h-4 w-4 text-muted-foreground hover:text-foreground transition-transform hover:-rotate-12" />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">
          <p>{isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
