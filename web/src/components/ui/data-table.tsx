import {
	type ColumnDef,
	createPaginatedRowModel,
	createSortedRowModel,
	flexRender,
	rowPaginationFeature,
	rowSortingFeature,
	type SortingState,
	sortFn_alphanumeric,
	sortFn_text,
	tableFeatures,
	useTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useId } from "react";

const features = tableFeatures({
	rowPaginationFeature,
	rowSortingFeature,
	paginatedRowModel: createPaginatedRowModel(),
	sortedRowModel: createSortedRowModel(),
	sortFns: { alphanumeric: sortFn_alphanumeric, text: sortFn_text },
});

export type DataTableColumn<Row extends object> = ColumnDef<
	typeof features,
	Row
>;

type DataTableProps<Row extends object> = {
	title: string;
	rowLabel: string;
	rows: Row[];
	columns: DataTableColumn<Row>[];
	page: number;
	pageSize: number;
	pageSizes: readonly number[];
	sorting: SortingState;
	onPageChange: (page: number) => void;
	onPageSizeChange: (size: number) => void;
	onSortingChange: (sorting: SortingState) => void;
};

export function DataTable<Row extends object>({
	title,
	rowLabel,
	rows,
	columns,
	page,
	pageSize,
	pageSizes,
	sorting,
	onPageChange,
	onPageSizeChange,
	onSortingChange,
}: DataTableProps<Row>) {
	const pageSizeId = useId();
	const table = useTable({
		features,
		data: rows,
		columns,
		enableMultiSort: false,
		state: { sorting, pagination: { pageIndex: page - 1, pageSize } },
		onSortingChange: (update) =>
			onSortingChange(typeof update === "function" ? update(sorting) : update),
	});
	const pageCount = Math.max(1, table.getPageCount());
	const visiblePages = getVisiblePageNumbers(pageCount, page);

	return (
		<div className="table-demo">
			<div className="table-toolbar">
				<div>
					<strong>{title}</strong>
					<span>
						{rows.length} {rowLabel}
					</span>
				</div>
				<label htmlFor={pageSizeId}>
					Rows
					<select
						id={pageSizeId}
						value={pageSize}
						onChange={(event) => onPageSizeChange(Number(event.target.value))}
					>
						{pageSizes.map((size) => (
							<option key={size} value={size}>
								{size}
							</option>
						))}
					</select>
				</label>
			</div>
			<div className="table-panel">
				<table>
					<caption className="sr-only">{title}</caption>
					<thead>
						{table.getHeaderGroups().map((group) => (
							<tr key={group.id}>
								{group.headers.map((header) => {
									const sorted = header.column.getIsSorted();
									const label = flexRender(
										header.column.columnDef.header,
										header.getContext(),
									);
									return (
										<th
											key={header.id}
											aria-sort={
												sorted === "asc"
													? "ascending"
													: sorted === "desc"
														? "descending"
														: undefined
											}
										>
											{header.isPlaceholder ? null : header.column.getCanSort() ? (
												<button
													type="button"
													className="table-sort-button"
													onClick={header.column.getToggleSortingHandler()}
													aria-label={
														typeof header.column.columnDef.header === "string"
															? `Sort by ${header.column.columnDef.header}`
															: undefined
													}
												>
													<span>{label}</span>
													<span className="table-sort-icon" aria-hidden="true">
														<SortIndicator direction={sorted} />
													</span>
												</button>
											) : (
												label
											)}
										</th>
									);
								})}
							</tr>
						))}
					</thead>
					<tbody>
						{table.getRowModel().rows.map((row) => (
							<tr key={row.id}>
								{row.getAllCells().map((cell) => (
									<td key={cell.id}>
										{flexRender(cell.column.columnDef.cell, cell.getContext())}
									</td>
								))}
							</tr>
						))}
						{rows.length === 0 && (
							<tr>
								<td colSpan={table.getAllLeafColumns().length}>No rows</td>
							</tr>
						)}
					</tbody>
				</table>
			</div>
			<div className="table-pagination-bar">
				<div className="table-page-summary">
					Page {page} of {pageCount}
				</div>
				<nav className="table-pagination" aria-label="Table pagination">
					<button
						type="button"
						onClick={() => onPageChange(page - 1)}
						disabled={!table.getCanPreviousPage()}
					>
						Previous
					</button>
					{visiblePages.map((pageNumber) => (
						<button
							type="button"
							key={pageNumber}
							className={page === pageNumber ? "active" : ""}
							aria-current={page === pageNumber ? "page" : undefined}
							onClick={() => onPageChange(pageNumber)}
						>
							{pageNumber}
						</button>
					))}
					<button
						type="button"
						onClick={() => onPageChange(page + 1)}
						disabled={!table.getCanNextPage()}
					>
						Next
					</button>
				</nav>
			</div>
		</div>
	);
}

function SortIndicator({ direction }: { direction: false | "asc" | "desc" }) {
	if (direction === "asc") return <ArrowUp className="icon" />;
	if (direction === "desc") return <ArrowDown className="icon" />;
	return <ArrowUpDown className="icon" />;
}

function getVisiblePageNumbers(pageCount: number, currentPage: number) {
	const center = Math.min(Math.max(currentPage, 1), pageCount);
	const start = Math.max(1, Math.min(center - 1, pageCount - 2));
	return Array.from(
		{ length: Math.min(3, pageCount) },
		(_, index) => start + index,
	);
}
