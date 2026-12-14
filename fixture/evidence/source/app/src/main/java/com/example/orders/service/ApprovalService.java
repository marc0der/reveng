package com.example.orders.service;

import com.example.orders.domain.PurchaseOrder;
import com.example.orders.repository.PurchaseOrderRepository;
import java.math.BigDecimal;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ApprovalService {

    private static final BigDecimal SECOND_APPROVAL_THRESHOLD = new BigDecimal("5000.00");

    private final PurchaseOrderRepository orders;
    private final JdbcTemplate jdbc;

    public ApprovalService(PurchaseOrderRepository orders, JdbcTemplate jdbc) {
        this.orders = orders;
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true)
    public List<PurchaseOrder> queue() {
        return orders.findByStatusOrderByOrderNumber("SUBMITTED");
    }

    public int requiredApprovals(PurchaseOrder order) {
        return order.getTotalAmount().compareTo(SECOND_APPROVAL_THRESHOLD) > 0 ? 2 : 1;
    }

    @Transactional
    public String decide(Long orderId, String approver, String decision, String comment) {
        return jdbc.queryForObject(
                "SELECT approve_order(?, ?, ?, ?)",
                String.class,
                orderId, approver, decision, comment);
    }
}
