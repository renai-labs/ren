import { afterAll } from "bun:test"
import { Shared } from "@ren/brain/testing"

afterAll(Shared.dispose)
