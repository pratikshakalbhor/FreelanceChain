import React, { createContext, useContext, useEffect } from 'react';

export const ThemeContext = createContext({ isDark: false, toggleTheme: () => {} });

export const ThemeProvider = ({ children }) => {
  useEffect(() => {
    // Remove obsolete theme preference; app uses one permanent light design.
    try { localStorage.removeItem('freelancechain_dark_theme'); } catch {}
    document.body.classList.add('light-theme');
    document.body.classList.remove('dark-theme');
  }, []);

  return (
    <ThemeContext.Provider value={{ isDark: false, toggleTheme: () => {} }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
