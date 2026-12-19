import type { Video } from "@shared/schemas/video.schema";
import { Link } from "@tanstack/react-router";
import type { SortingState } from "@tanstack/react-table";
import { useState } from "react";
import {
	DataTable,
	type DataTableColumn,
} from "../../components/ui/data-table";
import {
	formatDateTime,
	formatDuration,
	formatResolution,
	formatSizeMb,
} from "./format";

const PAGE_SIZES = [10, 25, 50] as const;

const columns: DataTableColumn<Video>[] = [
	{
		accessorKey: "originalName",
		header: "ファイル名",
		cell: ({ row }) => (
			<Link
				to="/videos/$videoId"
				params={{ videoId: row.original.id }}
				className="auth-open-button"
			>
				{row.original.originalName}
			</Link>
		),
	},
	{
		accessorKey: "durationSec",
		header: "長さ",
		cell: ({ row }) => formatDuration(row.original.durationSec),
	},
	{
		id: "resolution",
		header: "解像度",
		enableSorting: false,
		cell: ({ row }) =>
			formatResolution(row.original.width, row.original.height),
	},
	{
		accessorKey: "sizeBytes",
		header: "大きさ",
		cell: ({ row }) => formatSizeMb(row.original.sizeBytes),
	},
	{
		accessorKey: "hasAudio",
		header: "音声",
		enableSorting: false,
		cell: ({ row }) => (row.original.hasAudio ? "あり" : "なし"),
	},
	{
		accessorKey: "createdAt",
		header: "登録日時",
		cell: ({ row }) => formatDateTime(row.original.createdAt),
	},
];

export function VideoList({ videos }: { videos: Video[] }) {
	const [page, setPage] = useState(1);
	const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);
	const [sorting, setSorting] = useState<SortingState>([
		{ id: "createdAt", desc: true },
	]);

	if (videos.length === 0) {
		return (
			<p className="muted">
				まだ動画がありません。上のアップロードか録画で、最初の動画を登録してください。
			</p>
		);
	}

	return (
		<DataTable
			title="動画の一覧"
			rowLabel="件"
			rows={videos}
			columns={columns}
			page={page}
			pageSize={pageSize}
			pageSizes={PAGE_SIZES}
			sorting={sorting}
			onPageChange={setPage}
			onPageSizeChange={(size) => {
				setPageSize(size);
				setPage(1);
			}}
			onSortingChange={(next) => {
				setSorting(next);
				setPage(1);
			}}
		/>
	);
}
