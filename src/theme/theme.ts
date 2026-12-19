import { createContext, useContext } from 'react';
import { light } from './tokens';

export const PaperTheme = createContext(light);
export function usePaper() {
  return useContext(PaperTheme);
}
