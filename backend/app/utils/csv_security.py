import csv
from typing import Iterable, TextIO


def sanitize_csv_value(value) -> str:
    text = "" if value is None else str(value)
    if text.lstrip(" \t\r\n\v\f\ufeff").startswith(("=", "+", "-", "@")):
        return "'" + text
    return text


class SafeCSVWriter:
    def __init__(self, output: TextIO, **kwargs):
        self._writer = csv.writer(output, **kwargs)

    def writerow(self, row: Iterable[object]):
        self._writer.writerow([sanitize_csv_value(value) for value in row])

    def writerows(self, rows: Iterable[Iterable[object]]):
        for row in rows:
            self.writerow(row)
