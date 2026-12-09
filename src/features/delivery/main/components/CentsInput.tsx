'use client';

import React, { useLayoutEffect, useRef } from 'react';
import { Input } from '@/components/ui/input';
import { maskMoneyInput } from '@/features/delivery/main/lib/fee-mask';

interface CentsInputProps extends Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange'> {
  value: string;
  onValueChange: (value: string) => void;
}

export const CentsInput = ({ value, onValueChange, ...props }: CentsInputProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const moveCaretToEnd = useRef(false);
  const displayValue = value ? maskMoneyInput(value) : '';

  useLayoutEffect(() => {
    if (!moveCaretToEnd.current) return;
    const input = inputRef.current;
    if (input && document.activeElement === input) {
      input.setSelectionRange(input.value.length, input.value.length);
    }
    moveCaretToEnd.current = false;
  }, [displayValue]);

  return (
    <Input
      {...props}
      ref={inputRef}
      value={displayValue}
      onChange={(event) => {
        const nextValue = maskMoneyInput(event.currentTarget.value);
        moveCaretToEnd.current = nextValue !== displayValue;
        onValueChange(nextValue);
      }}
    />
  );
};
