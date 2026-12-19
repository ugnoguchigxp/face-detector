import type { SortingState } from "@tanstack/react-table";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";
import { DataTable, type DataTableColumn } from "./data-table";

type Order = { name: string; state: string };
const rows = [
	{ name: "Charlie", state: "Confirmed" },
	{ name: "Alice", state: "Pending" },
	{ name: "Bob", state: "Pending" },
];
const columns: DataTableColumn<Order>[] = [
	{ accessorKey: "name", header: "Name" },
	{ accessorKey: "state", header: () => "Order state", enableSorting: false },
];

function Orders({ data }: { data: Order[] }) {
	const [page, setPage] = useState(1);
	const [pageSize, setPageSize] = useState(2);
	const [sorting, setSorting] = useState<SortingState>([]);
	return (
		<DataTable
			title="Order inventory"
			rowLabel="orders"
			rows={data}
			columns={columns}
			page={page}
			pageSize={pageSize}
			pageSizes={[2, 3]}
			sorting={sorting}
			onPageChange={setPage}
			onPageSizeChange={(size) => {
				setPageSize(size);
				setPage(1);
			}}
			onSortingChange={setSorting}
		/>
	);
}

it("renders caller-provided data and forwards sort and page changes without a router or theme", async () => {
	const user = userEvent.setup();
	render(<Orders data={rows} />);
	const table = screen.getByRole("table", { name: "Order inventory" });
	expect(within(table).getAllByRole("row")).toHaveLength(3);
	expect(
		within(table).getByRole("columnheader", { name: "Order state" }),
	).toBeVisible();
	await user.click(within(table).getByRole("button", { name: "Sort by Name" }));
	expect(within(table).getAllByRole("row")[1]).toHaveTextContent("Alice");
	expect(
		within(table).getByRole("columnheader", { name: "Name" }),
	).toHaveAttribute("aria-sort", "ascending");
	await user.click(screen.getByRole("button", { name: "Next" }));
	expect(within(table).getByRole("cell", { name: "Charlie" })).toBeVisible();
	await user.selectOptions(screen.getByLabelText("Rows"), "3");
	expect(within(table).getAllByRole("row")).toHaveLength(4);
	expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
});

it("reports an empty data set without offering unavailable pages", () => {
	render(<Orders data={[]} />);
	expect(screen.getByRole("cell", { name: "No rows" })).toBeVisible();
	expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
	expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
});
