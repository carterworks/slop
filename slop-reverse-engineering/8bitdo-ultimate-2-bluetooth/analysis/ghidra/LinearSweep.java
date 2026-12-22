// Disassemble pi32v2 from every still-undefined two-byte boundary.
// @category Analysis

import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;

public class LinearSweep extends GhidraScript {
    @Override
    public void run() throws Exception {
        Address address = currentProgram.getMinAddress();
        Address end = currentProgram.getMaxAddress();
        long attempts = 0;
        while (address.compareTo(end) <= 0 && !monitor.isCancelled()) {
            if (getInstructionContaining(address) == null && getDataContaining(address) == null) {
                disassemble(address);
                attempts++;
            }
            address = address.add(2);
        }
        analyzeAll(currentProgram);
        println("attempts=" + attempts);
        println("instructions=" + currentProgram.getListing().getNumInstructions());
        println("functions=" + currentProgram.getFunctionManager().getFunctionCount());
    }
}
