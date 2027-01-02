import sys

from ifc_importer.process_job import process_job

process_job(sys.argv[1], sys.stdin.buffer.read().decode())
