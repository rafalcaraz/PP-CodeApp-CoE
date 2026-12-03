import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConsumptionBucket } from "../../shared/credit-reports";
import { ConsumptionTrend } from "./ConsumptionCharts";

const { chart, axis } = vi.hoisted(() => ({ chart: vi.fn(), axis: vi.fn() }));
vi.mock("recharts", () => {
  const Container = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    ResponsiveContainer: Container,
    BarChart: ({ children, data }: { children: ReactNode; data: unknown }) => { chart(data); return <div>{children}</div>; },
    YAxis: (props: unknown) => { axis(props); return null; },
    Bar: () => null, CartesianGrid: () => null, Legend: () => null, Tooltip: () => null, XAxis: () => null,
    Line: () => null, LineChart: Container,
  };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const bucket: ConsumptionBucket = {
  key: "2026-11-01", label: "2026-11-01", first: 1, second: 23, total: 24, reportedDays: 1, calendarDays: 1, partial: false,
};

describe("credit trend presentation", () => {
  it("bounds and formats the percentage axis while the table retains source credit amounts", () => {
    render(<FluentProvider theme={webLightTheme}><ConsumptionTrend buckets={[bucket]} metric="total" funding={false} share /></FluentProvider>);
    const props = axis.mock.lastCall![0];
    expect(props).toMatchObject({ domain: [0, 100], ticks: [0, 25, 50, 75, 100], allowDataOverflow: true });
    expect(props.tickFormatter(100.00000000000001)).toBe("100%");
    const data = chart.mock.lastCall![0];
    expect(data[0].first + data[0].second).toBe(100);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Table" }));
    const table = screen.getByRole("table", { name: "Consumption timeline in credits" });
    expect(table).toHaveTextContent("1");
    expect(table).toHaveTextContent("23");
    expect(table).toHaveTextContent("4.17%");
    expect(table).toHaveTextContent("95.83%");
    expect(screen.queryByRole("img", { name: "Consumption timeline" })).not.toBeInTheDocument();
    expect(bucket).toMatchObject({ first: 1, second: 23, total: 24 });
  });
});
