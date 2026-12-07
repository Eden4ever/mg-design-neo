import * as echarts from 'echarts/dist/echarts.esm.mjs';
import type { EChartsOption, EChartsType, ECElementEvent } from 'echarts/dist/echarts.esm.mjs';
import { useEffect, useRef, useState } from 'react';


export function Chart({ option, height = 320, label, onSelect }: {
  option: EChartsOption;
  height?: number;
  label: string;
  onSelect?: (name: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const selectRef = useRef(onSelect);
  const [dark, setDark] = useState(() => document.documentElement.getAttribute('data-mg-theme') === 'dark');
  selectRef.current = onSelect;

  useEffect(() => {
    const observer = new MutationObserver(() => setDark(document.documentElement.getAttribute('data-mg-theme') === 'dark'));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mg-theme'] });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!host.current) return;
    const instance = echarts.init(host.current);
    chart.current = instance;
    const resize = new ResizeObserver(() => instance.resize());
    resize.observe(host.current);
    instance.on('click', (params: ECElementEvent) => {
      const name = (params as { name?: unknown }).name;
      if (typeof name === 'string') selectRef.current?.(name);
    });
    return () => { resize.disconnect(); instance.dispose(); chart.current = null; };
  }, []);
  useEffect(() => {
    chart.current?.setOption({
      backgroundColor: 'transparent',
      textStyle: { color: dark ? '#d7dee8' : '#34495e', fontFamily: 'inherit' },
      ...option,
    }, true);
  }, [option, dark]);
  return <div ref={host} role="img" aria-label={label} style={{ width: '100%', height }} />;
}
