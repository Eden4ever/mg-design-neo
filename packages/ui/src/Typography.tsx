import { Typography } from 'antd';
import type { ComponentType, PropsWithChildren } from 'react';
import type { TextProps } from 'antd/es/typography/Text.js';
import type { ParagraphProps } from 'antd/es/typography/Paragraph.js';

// React 19 checks children separately from Ant Design 5's Typography props.
// These aliases restore the runtime-supported children contract in one place.
export const Text = Typography.Text as ComponentType<PropsWithChildren<TextProps>>;
export const Paragraph = Typography.Paragraph as ComponentType<PropsWithChildren<ParagraphProps>>;
