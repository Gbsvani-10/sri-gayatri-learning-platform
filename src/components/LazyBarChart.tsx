import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';

interface LazyBarChartProps {
  data: Array<{ name: string; value: number }>;
  fill?: string;
  domain?: [number, number];
  valueLabel?: (val: number) => string;
}

export default function LazyBarChart({
  data,
  fill = '#0B1F3A',
  domain,
  valueLabel,
}: LazyBarChartProps) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data}>
        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
        <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#334155' }} />
        <YAxis domain={domain} tick={{ fontSize: 12, fill: '#334155' }} />
        <Tooltip formatter={(val) => (valueLabel ? valueLabel(Number(val)) : String(val))} />
        <Bar dataKey="value" fill={fill} radius={[6, 6, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}
